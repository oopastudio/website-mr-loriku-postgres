import { eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { rowsOf, withOrg } from '@/lib/db/client';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { wmsSkuLinks } from '@/modules/wms/schema';
import { applyChanges, checkChanges, optionCode, optionCodes, parseCsv, PROPOSAL_HEADER, proposalRow, proposeSkus, readCatalogue, toCsv, toWmsCode, undoCsv, type CatalogueVariant } from '@/modules/wms/sku-proposal';
import { ORG, uid } from './helpers';

// SKU proposal and apply for the warehouse link: one SKU per variant, checked before anything is written.

const v = (variantId: number, productId: number, sku: string | null, options: (string | null)[] = [null, null, null], extra: Partial<CatalogueVariant> = {}): CatalogueVariant => ({
  variantId, stockItemId: variantId + 1000, productId, product: `P${productId}`, brand: 'B', status: 'active', variant: options.filter(Boolean).join(' / ') || 'Default Title',
  options, sku, barcode: null, grams: 0, atWms: false, ...extra,
});

describe('proposal (pure)', () => {
  it('shortens option values: sizes stay, words shorten', () => {
    expect(optionCode('XL')).toBe('XL');
    expect(optionCode('77R')).toBe('77R');
    expect(optionCode('10')).toBe('10');
    expect(optionCode('Navy')).toBe('NAVY'); // four letters or fewer stay whole
    expect(optionCode('Charcoal')).toBe('CHA');
    expect(optionCode('Hi-Vis Orange')).toBe('HIVIOR');
    expect(optionCode('Black/White')).toBe('BLWH');
    expect(optionCode('2XL Tall')).toBe('2XLTALL');
    expect(optionCode('  ')).toBe('');
    // two values that would shorten alike get longer codes, all of one option the same length
    expect([...optionCodes(['Black/Green/White', 'Black/Grey/White', 'Navy/Grey/White']).values()]).toEqual(['BLACGREEWHIT', 'BLACGREYWHIT', 'NAVYGREYWHIT']);
    expect([...optionCodes(['Green', 'Grey', 'Navy']).values()]).toEqual(['GRE', 'GREY', 'NAVY']);
    expect([...optionCodes(['Black', 'Blue']).values()]).toEqual(['BLA', 'BLUE']);
  });

  it('makes valid WMS codes', () => {
    expect(toWmsCode('bc8085t navy / l')).toBe('BC8085T-NAVY-/-L');
    expect(toWmsCode('--ab__c..')).toBe('AB__C');
    expect(toWmsCode('x'.repeat(80))).toHaveLength(64);
  });

  it('keeps unique valid SKUs and gives shared, empty and id-like ones a code of their own', () => {
    const cat = [
      v(1, 10, 'BC8085T', ['Navy', 'L', null]), v(2, 10, 'BC8085T', ['Navy', 'XL', null]), v(3, 10, 'BC8085T', ['Black', 'L', null]),
      v(4, 20, 'UNIQUE-1'),
      v(5, 30, null, ['S', null, null]), v(6, 30, null, ['M', null, null]),
      v(7, 40, '49176112038184'),
      v(8, 50, 'BC8085T-NAVY-L'), // outside the scope: already uses the code the rule wants
    ];
    const out = proposeSkus(cat, cat.slice(0, 7));
    const by = new Map(out.map((p) => [p.variantId, p]));
    expect(by.get(4)).toMatchObject({ proposed: 'UNIQUE-1', source: 'keep' });
    expect(by.get(1)).toMatchObject({ proposed: 'BC8085T-NAVY-L-2', source: 'rule', note: expect.stringMatching(/Shared by 3 variants; BC8085T-NAVY-L was taken/) });
    expect(by.get(2)!.proposed).toBe('BC8085T-NAVY-XL');
    expect(by.get(3)!.proposed).toBe('BC8085T-BLA-L');
    expect(by.get(5)!.proposed).toBe('ML-30-S');
    expect(by.get(6)!.proposed).toBe('ML-30-M');
    expect(by.get(7)).toMatchObject({ proposed: 'ML-40', note: 'Shopify id, not a code' });
    // every proposal unique, and none clashes with a SKU that stays
    const codes = out.map((p) => p.proposed.toLowerCase());
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).not.toContain('bc8085t-navy-l');
  });

  it('reads back what it writes, quotes and newlines included', () => {
    const rows = [['a', 'b,c', 'd "e"'], ['line\nbreak', '', 'x']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
    expect(parseCsv('﻿A,B\nC,D\n\n')).toEqual([['A', 'B'], ['C', 'D']]);
  });
});

describe('check and apply (database)', () => {
  let ids: { variantId: number; stockItemId: number }[];
  const tag = uid().toUpperCase().slice(0, 6);

  beforeAll(async () => {
    ids = await withOrg(async (tx) => {
      const pid = 9_300_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
      const [cat] = rowsOf<{ id: number }>(await tx.execute(sql`select id from categories order by id limit 1`));
      const now = new Date();
      await tx.insert(products).values({ id: pid, organisationId: ORG, handle: `sku-test-${uid()}`, title: `SKU test ${tag}`, bodyHtml: '', tags: [], categoryId: Number(cat.id), createdAt: now, updatedAt: now });
      const out: { variantId: number; stockItemId: number }[] = [];
      for (const [i, size] of ['S', 'M', 'L'].entries()) {
        await tx.insert(variants).values({ id: pid + 1 + i, organisationId: ORG, productId: pid, position: i + 1, title: size, option1: size, sku: `STYLE-${tag}`, price: '10.00', priceCents: 1000 });
        const [si] = await tx.insert(stockItems).values({ organisationId: ORG, variantId: pid + 1 + i }).returning();
        out.push({ variantId: pid + 1 + i, stockItemId: si.id });
      }
      return out;
    }, ORG);
  });

  const read = () => withOrg((tx) => tx.select().from(variants).where(inArray(variants.id, ids.map((x) => x.variantId))).orderBy(variants.id), ORG);
  /** The proposal CSV for the test product only, as the script writes it. */
  const proposalCsv = () => withOrg(async (tx) => {
    const cat = await readCatalogue(tx);
    const scope = cat.filter((c) => ids.some((x) => x.variantId === c.variantId));
    return { csv: toCsv([[...PROPOSAL_HEADER], ...proposeSkus(cat, scope).map(proposalRow)]), scope };
  }, ORG);

  it('proposes, checks, applies and undoes', async () => {
    const { csv } = await proposalCsv();
    const [header, ...rows] = parseCsv(csv);
    expect(rows.map((r) => r[header.indexOf('Proposed SKU')])).toEqual([`STYLE-${tag}-S`, `STYLE-${tag}-M`, `STYLE-${tag}-L`]);
    // the team fills a barcode and a weight on the first row
    rows[0][header.indexOf('Barcode')] = '9300000000017';
    rows[0][header.indexOf('Weight (g)')] = '250';
    const filled = toCsv([header, ...rows]);

    const checked = await withOrg((tx) => checkChanges(tx, filled), ORG);
    expect(checked.errors).toEqual([]);
    expect(checked.changes).toHaveLength(3);
    expect(checked.changes[0]).toMatchObject({ sku: `STYLE-${tag}-S`, barcode: '9300000000017', grams: 250 });
    expect((await read()).map((x) => x.sku)).toEqual([`STYLE-${tag}`, `STYLE-${tag}`, `STYLE-${tag}`]); // checking writes nothing

    await withOrg((tx) => applyChanges(tx, checked), ORG);
    expect((await read()).map((x) => [x.sku, x.barcode, x.grams])).toEqual([[`STYLE-${tag}-S`, '9300000000017', 250], [`STYLE-${tag}-M`, null, 0], [`STYLE-${tag}-L`, null, 0]]);

    // the same file again: the SKUs changed since the export
    const again = await withOrg((tx) => checkChanges(tx, filled), ORG);
    expect(again.errors[0]).toMatch(/changed since the export/);

    // the undo file puts the shared SKU back exactly, barcode and weight too
    const undo = await withOrg((tx) => checkChanges(tx, undoCsv(checked)), ORG);
    expect(undo).toMatchObject({ restore: true, errors: [] });
    await withOrg((tx) => applyChanges(tx, undo), ORG);
    expect((await read()).map((x) => [x.sku, x.barcode, x.grams])).toEqual([[`STYLE-${tag}`, null, 0], [`STYLE-${tag}`, null, 0], [`STYLE-${tag}`, null, 0]]);
  });

  it('refuses a duplicate, an invalid code, a bad weight, and a change to an item linked in the warehouse', async () => {
    const { csv } = await proposalCsv();
    const [header, ...rows] = parseCsv(csv);
    const sku = header.indexOf('Proposed SKU');
    rows[0][sku] = `DUP-${tag}`;
    rows[1][sku] = `dup-${tag} `; // same code, other case and a space
    rows[2][sku] = 'bad code!';
    rows[2][header.indexOf('Weight (g)')] = '1.5';
    const checked = await withOrg((tx) => checkChanges(tx, toCsv([header, ...rows])), ORG);
    expect(checked.errors.join('\n')).toMatch(/would be used by 2 variants/);
    expect(checked.errors.join('\n')).toMatch(/isn’t a valid code/);
    expect(checked.errors.join('\n')).toMatch(/whole grams/);
    await expect(withOrg((tx) => applyChanges(tx, checked), ORG)).rejects.toThrow(/errors/);

    await withOrg((tx) => tx.insert(wmsSkuLinks).values({ organisationId: ORG, stockItemId: ids[0].stockItemId, wmsSkuCode: `STYLE-${tag}`, status: 'linked' }), ORG);
    const linked = await withOrg((tx) => checkChanges(tx, csv), ORG);
    expect(linked.errors.join('\n')).toMatch(/already linked in the warehouse/);
    await withOrg((tx) => tx.delete(wmsSkuLinks).where(eq(wmsSkuLinks.stockItemId, ids[0].stockItemId)), ORG);
  });

  it('refuses a file without the proposal columns', async () => {
    const r = await withOrg((tx) => checkChanges(tx, 'a,b\n1,2\n'), ORG);
    expect(r.errors[0]).toMatch(/needs the columns/);
  });
});
