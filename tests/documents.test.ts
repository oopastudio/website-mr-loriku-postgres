import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { desc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { invoices } from '@/modules/customers/schema';
import { amount, day, group, invoiceDoc, purchaseOrderDoc, quoteDoc } from '@/modules/documents/load';
import { renderDoc, type Doc } from '@/modules/documents/pdf';
import { quotes } from '@/modules/orders/schema';
import { purchaseOrders } from '@/modules/purchasing/schema';
import { ORG } from './helpers';

// PDFs of purchase orders, quotes, pro forma invoices and invoices, built from the latest of each in the
// staging data the other tests leave behind. DOC_PDF_OUT=<folder> also writes the PDFs there to look at.
const pdf = async (name: string, d: Doc) => {
  const buf = await renderDoc(d);
  expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  if (process.env.DOC_PDF_OUT) writeFileSync(join(process.env.DOC_PDF_OUT, `${name}.pdf`), buf);
};

describe('document PDFs', () => {
  it('formats money in the document currency and dates in Dili', () => {
    expect(amount(1234567)).toBe('$12,345.67');
    expect(amount(-500)).toBe('-$5.00');
    expect(amount(12345, 'AUD')).toBe('123.45 AUD');
    expect(amount(1500, 'JPY', 0)).toBe('1,500 JPY');
    expect(day('2026-11-06')).toBe('06 Nov 2026');
    expect(day(new Date('2026-11-05T20:00:00Z'))).toBe('06 Nov 2026'); // 05:00 next day in Dili
  });

  it('runs a long document over more than one page', async () => {
    const d: Doc = {
      title: 'Quote', numberLabel: 'Quote no', number: 'QT-26-99999', date: '06 Nov 2026', headExtra: [], author: 'Mr. Loriku Unipessoal Lda.',
      parties: [{ label: 'Bill to', name: 'Escola Básica Comoro', lines: ['Comoro, Díli'] }, { label: 'Customer contact' }, { label: 'Ship to' }], strip: [['Line items', '70']], supplierSku: false, prices: true, contact: ['Mr. Loriku Unipessoal Lda.'],
      groups: Array.from({ length: 70 }, (_, i) => [{ kind: 'item' as const, title: 'Polo shirt, school crest', variant: `Navy · Size ${i % 6 + 6}`, sku: `POLO-${i}`, qty: 10, unit: '$12.00', amount: '$120.00' }]),
      totals: [{ label: 'Total (USD)', value: '$8,400.00', kind: 'grand' }], notes: [{ label: 'Note', text: 'Delivery to the school in two lots.' }],
    };
    const buf = await renderDoc(d);
    expect(buf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThan(1);
    if (process.env.DOC_PDF_OUT) writeFileSync(join(process.env.DOC_PDF_OUT, 'long.pdf'), buf);
  });

  it('groups sizes of one product and colour under one row, with customisation under it', async () => {
    const L = (product: string, variant: string, sku: string, qty: number, unit: number, custom = false) => ({ product, variant, sku, custom, qty, unitCents: unit, amountCents: qty * unit });
    const groups = group([
      L('Stryke Long Sleeve Shirt', 'Black / M', '72399-BLK-M', 2, 25000), L('Stryke Long Sleeve Shirt', 'Black / L', '72399-BLK-L', 3, 25000),
      L('Embroidery - Left chest logo', 'Thread: White', 'EMB-LC', 5, 1500, true),
      L('A/T Mid Waterproof Boot', '8 / Black', '12446-BLK-8', 1, 26000), L('Stryke Long Sleeve Shirt', 'Navy / M', '72399-NVY-M', 1, 25000),
    ], (v) => amount(v), new Map());
    expect(groups.map((g) => g.map((r) => r.kind))).toEqual([['group', 'cust', 'size', 'size'], ['item'], ['item']]);
    expect(groups[0][0]).toMatchObject({ title: 'Stryke Long Sleeve Shirt', variant: 'Black', sku: '72399-BLK', qty: 5, amount: '$1,250.00' });
    expect(groups[0][3]).toMatchObject({ title: 'Size L', last: true });
    expect(groups[1][0].variant).toBe('Black · Size 8');
    await pdf('grouped', {
      title: 'Invoice', numberLabel: 'Invoice no', number: 'INV-2026-99999', date: '06 Nov 2026', headExtra: [], author: 'Mr. Loriku Unipessoal Lda.',
      parties: [{ label: 'Bill to', name: 'Escola Básica Comoro', lines: ['Comoro', 'Díli'] }, { label: 'Customer contact', kv: [['Name', 'Maria']] }, { label: 'Ship to', lines: ['Collection / no shipping'] }], strip: [['Line items', '5']], supplierSku: false, prices: true, contact: ['Mr. Loriku Unipessoal Lda.'],
      groups, totals: [{ label: 'Total (USD)', value: '$1,826.00', kind: 'grand' }], notes: [],
    });
  });

  it('renders a purchase order, with or without prices', async () => {
    await withOrg(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).orderBy(desc(purchaseOrders.id)).limit(1);
      expect(po, 'staging has a purchase order (run the purchasing tests)').toBeTruthy();
      const d = (await purchaseOrderDoc(tx, po.id, true))!;
      expect(d.number).toBe(po.number);
      expect(d.parties[0].label).toBe('Supplier');
      expect(d.supplierSku).toBe(true);
      await pdf('purchase-order', d);
      const blind = (await purchaseOrderDoc(tx, po.id, false))!;
      expect(blind.prices).toBe(false);
      await pdf('purchase-order-no-prices', blind);
    }, ORG);
  });

  it('renders a quote and the same quote as a pro forma invoice', async () => {
    await withOrg(async (tx) => {
      const [q] = await tx.select().from(quotes).orderBy(desc(quotes.id)).limit(1);
      expect(q, 'staging has a quote (run the orders tests)').toBeTruthy();
      const quote = (await quoteDoc(tx, q.id, false))!;
      const pi = (await quoteDoc(tx, q.id, true))!;
      expect(quote.totals.find((t) => t.kind === 'grand')?.value).toBe(amount(q.totalCents));
      expect(pi.number).toBe(q.number.replace(/^QT-/, 'PI-'));
      expect(pi.pay).toBeTruthy();
      expect(pi.totals.find((t) => t.kind === 'due')?.value).toBe(amount(q.totalCents));
      await pdf('quote', quote);
      await pdf('pro-forma-invoice', pi);
    }, ORG);
  });

  it('renders an invoice with what is left to pay', async () => {
    await withOrg(async (tx) => {
      const [inv] = await tx.select().from(invoices).orderBy(desc(invoices.id)).limit(1);
      expect(inv, 'staging has an invoice (run the purchasing tests)').toBeTruthy();
      const d = (await invoiceDoc(tx, inv.id))!;
      expect(d.number).toBe(inv.number);
      expect(d.totals.find((t) => t.kind === 'due')?.value).toBe(amount(inv.status === 'void' ? 0 : inv.totalCents - inv.paidCents));
      await pdf('invoice', d);
    }, ORG);
  });
});
