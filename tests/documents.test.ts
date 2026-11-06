import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { desc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { invoices } from '@/modules/customers/schema';
import { amount, day, invoiceDoc, purchaseOrderDoc, quoteDoc } from '@/modules/documents/load';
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
    expect(amount(-500)).toBe('−$5.00');
    expect(amount(12345, 'AUD')).toBe('123.45 AUD');
    expect(amount(1500, 'JPY', 0)).toBe('1,500 JPY');
    expect(day('2026-11-06')).toBe('6 Nov 2026');
    expect(day(new Date('2026-11-05T20:00:00Z'))).toBe('6 Nov 2026'); // 05:00 next day in Dili
  });

  it('runs a long document over more than one page', async () => {
    const d: Doc = {
      title: 'Quote', number: 'QT-26-99999', from: ['Mr. Loriku Unipessoal Lda.'], to: { heading: 'Prepared for', lines: ['Escola Básica Comoro'] }, meta: [['Date', '6 Nov 2026']], prices: true,
      lines: Array.from({ length: 70 }, (_, i) => ({ description: `Polo shirt, school crest — size ${i % 6 + 6}`, detail: `SKU POLO-${i}`, quantity: 10, unit: '$12.00', amount: '$120.00' })),
      totals: [{ label: 'Total', value: '$8,400.00', strong: true }], notes: [{ heading: 'Notes', text: 'Delivery to the school in two lots.' }],
    };
    const buf = await renderDoc(d);
    expect(buf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThan(1);
    if (process.env.DOC_PDF_OUT) writeFileSync(join(process.env.DOC_PDF_OUT, 'long.pdf'), buf);
  });

  it('renders a purchase order, with or without prices', async () => {
    await withOrg(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).orderBy(desc(purchaseOrders.id)).limit(1);
      expect(po, 'staging has a purchase order (run the purchasing tests)').toBeTruthy();
      const d = (await purchaseOrderDoc(tx, po.id, true))!;
      expect(d.number).toBe(po.number);
      expect(d.to.heading).toBe('Supplier');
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
      expect(quote.totals.at(-1)?.value ?? '').toContain('$');
      expect(pi.number).toBe(q.number.replace(/^QT-/, 'PI-'));
      expect(pi.notes.map((n) => n.heading)).toContain('How to pay');
      expect(pi.totals.find((t) => t.strong)?.value).toBe(amount(q.totalCents));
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
      expect(d.totals.find((t) => t.strong)?.value).toBe(amount(inv.paidCents > 0 ? inv.totalCents - inv.paidCents : inv.totalCents));
      await pdf('invoice', d);
    }, ORG);
  });
});
