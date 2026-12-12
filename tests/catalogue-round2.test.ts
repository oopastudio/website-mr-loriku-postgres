import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { auditEvents } from '@/lib/audit/schema';
import { enqueue } from '@/lib/outbox';
import { outbox } from '@/lib/outbox/schema';
import { maskPayload, recipientOf, retryOutboxMessage } from '@/lib/outbox/admin';
import { categories, productOptions, products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { addVariant, CatalogueError, createProduct, descriptionHtml, parsePrice, setProductStatus, updateProductDetails, updateVariant } from '@/modules/catalogue/service';
import { ORG, seededActor, uid } from './helpers';

// 29 Nov test, round 2: M2 (product create, edit, price, archive) and M3 (outbox page: masking and retry).

let leaf = 0;
beforeAll(async () => {
  // An open lowest-level category that keeps stock
  const [row] = await withOrg((tx) => tx.select({ id: categories.id }).from(categories)
    .where(and(eq(categories.active, true), eq(categories.stockTracked, true), sql`not exists (select 1 from categories k where k.parent_id = ${categories.id})`)).limit(1));
  expect(row).toBeTruthy();
  leaf = row.id;
});

const lastAudit = (action: string, entityId: number) => withOrg(async (tx) => (await tx.select().from(auditEvents)
  .where(and(eq(auditEvents.action, action), eq(auditEvents.entityId, String(entityId)))).orderBy(desc(auditEvents.id)).limit(1))[0]);

describe('M2: products', () => {
  it('parses prices as cents and refuses nonsense', () => {
    expect(parsePrice('12.5')).toBe(1250);
    expect(parsePrice('$1,200.00')).toBe(120000);
    expect(parsePrice('')).toBeNull();
    expect(() => parsePrice('12.345')).toThrow(CatalogueError);
    expect(() => parsePrice('abc')).toThrow(CatalogueError);
  });

  it('stores a typed description as escaped paragraphs, never raw HTML', () => {
    expect(descriptionHtml('Line one\n\n<script>x</script>')).toBe('<p>Line one</p>\n<p>&lt;script&gt;x&lt;/script&gt;</p>');
  });

  it('a Manager creates a draft with variants and stock items, but cannot set prices or put it on sale', async () => {
    const manager = await seededActor('manager');
    const tag = uid().toUpperCase();
    await expect(createProduct(manager, { title: `R2 test ${tag}`, categoryId: leaf, status: 'draft', variants: [{ title: 'Small', priceCents: 500 }] })).rejects.toThrow(/Only the Owner sets prices/);
    await expect(createProduct(manager, { title: `R2 test ${tag}`, categoryId: leaf, status: 'active', variants: [{ title: 'Small' }] })).rejects.toThrow(/every variant has a price/);
    const id = await createProduct(manager, { title: `R2 test ${tag}`, categoryId: leaf, status: 'draft', optionName: 'Size', variants: [{ title: 'Small', sku: `R2-${tag}-S` }, { title: 'Large', sku: `R2-${tag}-L` }, { title: '', sku: '' }] });
    const [p] = await withOrg((tx) => tx.select().from(products).where(eq(products.id, id)));
    expect(p).toMatchObject({ status: 'draft', categoryId: leaf, title: `R2 test ${tag}` });
    const vs = await withOrg((tx) => tx.select().from(variants).where(eq(variants.productId, id)));
    expect(vs.map((v) => v.title).sort()).toEqual(['Large', 'Small']);
    const items = await withOrg((tx) => tx.select().from(stockItems).where(inArray(stockItems.variantId, vs.map((v) => v.id))));
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.tracked)).toBe(true);
    const [opt] = await withOrg((tx) => tx.select().from(productOptions).where(eq(productOptions.productId, id)));
    expect(opt).toMatchObject({ name: 'Size', values: ['Small', 'Large'] });
    expect(await lastAudit('product.create', id)).toBeTruthy();
    // No price yet, so it can't go on sale
    await expect(setProductStatus(manager, id, 'active')).rejects.toThrow(/every variant has a price/);
    // A Manager's price change is refused
    await expect(updateVariant(manager, vs[0].id, { priceCents: 900 })).rejects.toThrow(PermissionDenied);
  });

  it('refuses a SKU or barcode another variant already uses', async () => {
    const owner = await seededActor('owner');
    const tag = uid().toUpperCase();
    await createProduct(owner, { title: `R2 dupe ${tag}`, categoryId: leaf, status: 'draft', variants: [{ sku: `R2-${tag}`, barcode: `R2B${tag}` }] });
    await expect(createProduct(owner, { title: `R2 dupe ${tag} b`, categoryId: leaf, status: 'draft', variants: [{ sku: `R2-${tag}` }] })).rejects.toThrow(/already uses SKU/);
    await expect(createProduct(owner, { title: `R2 dupe ${tag} c`, categoryId: leaf, status: 'draft', variants: [{ barcode: `R2B${tag}` }] })).rejects.toThrow(/barcode/);
  });

  it('the Owner prices, puts on sale, archives and restores; price changes are audited with old and new', async () => {
    const owner = await seededActor('owner');
    const tag = uid().toUpperCase();
    const id = await createProduct(owner, { title: `R2 owner ${tag}`, categoryId: leaf, status: 'draft', optionName: 'Colour', variants: [{ title: 'Red', priceCents: 1000 }, { title: 'Blue' }] });
    const vs = await withOrg((tx) => tx.select().from(variants).where(eq(variants.productId, id)));
    const blue = vs.find((v) => v.title === 'Blue')!;
    await updateVariant(owner, blue.id, { priceCents: 1250, sku: `R2-${tag}-B` });
    const [after] = await withOrg((tx) => tx.select().from(variants).where(eq(variants.id, blue.id)));
    expect(after).toMatchObject({ priceCents: 1250, sku: `R2-${tag}-B` });
    expect(Number(after.price)).toBe(12.5);
    expect(await lastAudit('product.price_change', blue.id)).toMatchObject({ before: { priceCents: null }, after: { priceCents: 1250 } });

    expect(await setProductStatus(owner, id, 'active')).toBe(true);
    // A product on sale can't lose a price, and a new variant on it needs one
    await expect(updateVariant(owner, blue.id, { priceCents: null })).rejects.toThrow(/needs a price/);
    await expect(addVariant(owner, id, { title: 'Green' })).rejects.toThrow(/every variant has a price/);
    await addVariant(owner, id, { title: 'Green', priceCents: 1100 });

    await updateProductDetails(owner, id, { title: `R2 owner ${tag} renamed`, description: 'New text' });
    const [p] = await withOrg((tx) => tx.select().from(products).where(eq(products.id, id)));
    expect(p).toMatchObject({ title: `R2 owner ${tag} renamed`, bodyHtml: '<p>New text</p>' });

    await setProductStatus(owner, id, 'archived');
    expect(await lastAudit('product.archive', id)).toBeTruthy();
    await setProductStatus(owner, id, 'draft');
    expect(await lastAudit('product.unarchive', id)).toMatchObject({ before: { status: 'archived' }, after: { status: 'draft' } });
  });

  it('a Cashier cannot create or edit products', async () => {
    const cashier = await seededActor('cashier');
    await expect(createProduct(cashier, { title: 'x', categoryId: leaf, status: 'draft', variants: [{ sku: 'x' }] })).rejects.toThrow(PermissionDenied);
  });
});

describe('M3: outbox page', () => {
  it('masks codes, tokens and private links in a payload', () => {
    const masked = maskPayload({ to: 'a@b.test', template: 'sign_in_code', params: { code: '123456', link: 'https://shop.test/proof/abcdefghijklmnopqrstu', number: 'ORD-1', note: 'see https://x.test/q/ABCDEFGHIJKLMNOPQRS?token=zzz' } }) as { params: Record<string, string>; to: string };
    expect(masked.to).toBe('a@b.test');
    expect(masked.params.code).toBe('••••••');
    expect(masked.params.link).toBe('https://shop.test/••••••');
    expect(masked.params.number).toBe('ORD-1');
    expect(masked.params.note).not.toContain('ABCDEFGHIJKLMNOPQRS');
    expect(masked.params.note).not.toContain('zzz');
    expect(recipientOf('email.send', { to: 'owner' })).toBe('Owner');
  });

  it('retries only a failed message, and only for the Owner', async () => {
    const owner = await seededActor('owner');
    const manager = await seededActor('manager');
    const id = await withOrg((tx) => enqueue(tx, ORG, `test.${uid()}`, { to: 'x@y.test' }, { runAfter: new Date(Date.now() + 86_400_000) }));
    await expect(retryOutboxMessage(owner, id)).rejects.toThrow(/Only a failed message/);
    await withOrg((tx) => tx.update(outbox).set({ status: 'dead', attempts: 8, lastError: 'provider down' }).where(eq(outbox.id, id)));
    await expect(retryOutboxMessage(manager, id)).rejects.toThrow(PermissionDenied);
    await retryOutboxMessage(owner, id);
    const [row] = await withOrg((tx) => tx.select().from(outbox).where(eq(outbox.id, id)));
    expect(row).toMatchObject({ status: 'pending', attempts: 0 });
    expect(await lastAudit('outbox.retry', id)).toBeTruthy();
    // Park it so no worker run picks up the test row
    await withOrg((tx) => tx.update(outbox).set({ status: 'sent' }).where(eq(outbox.id, id)));
  });
});
