// Builds the Doc for each printable document from its records. Read-only: printing never changes a
// document. Business details come from Settings (PDFs: …); a pro forma invoice is the quote's prices
// set out as a request for payment, so it has no number series of its own (QT-26-00012 → PI-26-00012).

import { asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { SETTINGS } from '@/lib/settings/defaults';
import { products, variants } from '@/modules/catalogue/schema';
import { companies, invoiceLines, invoices } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { quoteLines, quotes } from '@/modules/orders/schema';
import { diliDay } from '@/modules/platform/fx';
import { currencies, locations, settings } from '@/modules/platform/schema';
import { poWithLines } from '@/modules/purchasing/service';
import { suppliers } from '@/modules/purchasing/schema';
import { orders } from '@/modules/sales/schema';
import type { Doc } from './pdf';

const KEYS = ['document_business_name', 'document_address', 'document_contact', 'document_tax_number', 'document_bank_details', 'bank_transfer_details'] as const;
type Business = Record<(typeof KEYS)[number], string>;

async function business(tx: Tx): Promise<Business> {
  const rows = await tx.select().from(settings).where(inArray(settings.key, [...KEYS]));
  const got = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(KEYS.map((k) => [k, String(got.get(k) ?? SETTINGS[k].default).trim()])) as Business;
}
const split = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const fromLines = (b: Business) => [b.document_business_name, ...split(b.document_address), ...split(b.document_contact), b.document_tax_number && `TIN ${b.document_tax_number}`].filter(Boolean);
// The checkout's bank details end "Put your order number in the reference."; documents say which number instead.
const bankText = (b: Business) => (b.document_bank_details ? split(b.document_bank_details).join('\n') : b.bank_transfer_details.replace(/[^.]*\breference\b[^.]*\.?/gi, '').trim());

/** 12345 → "$123.45" (USD) or "123.45 AUD", in the currency's own minor units. */
export function amount(minor: number, currency = 'USD', minorUnits = 2) {
  const v = (Math.abs(minor) / 10 ** minorUnits).toLocaleString('en-AU', { minimumFractionDigits: minorUnits, maximumFractionDigits: minorUnits });
  const sign = minor < 0 ? '−' : '';
  return currency === 'USD' ? `${sign}$${v}` : `${sign}${v} ${currency}`;
}
/** '2026-11-06' or a Date → "6 Nov 2026" (Dili). */
export function day(d: string | Date | null | undefined) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(`${d}T12:00:00Z`) : d;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dili' });
}
const terms = (days: number | null | undefined) => (days ? `${days} day${days === 1 ? '' : 's'}` : 'Pay on order');
const country = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; } };

/** Purchase order, to send to the supplier. prices = false for a role that can't see costs. */
export async function purchaseOrderDoc(tx: Tx, id: number, prices: boolean): Promise<Doc | null> {
  const d = await poWithLines(tx, id);
  if (!d) return null;
  const { po, lines } = d;
  const [[sup], [dest], [cur], b] = await Promise.all([
    tx.select().from(suppliers).where(eq(suppliers.id, po.supplierId)),
    tx.select().from(locations).where(eq(locations.id, po.destinationId)),
    tx.select({ minorUnits: currencies.minorUnits }).from(currencies).where(eq(currencies.code, po.currency)),
    business(tx),
  ]);
  const items = lines.length
    ? await tx.select({ id: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku }).from(stockItems)
      .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId)).where(inArray(stockItems.id, lines.map((l) => l.stockItemId)))
    : [];
  const name = new Map(items.map((i) => [i.id, i]));
  const m = (v: number) => amount(v, po.currency, cur?.minorUnits ?? 2);
  const live = lines.filter((l) => l.quantity - l.cancelled > 0);
  return {
    title: 'Purchase order',
    number: po.number,
    status: ['draft', 'submitted'].includes(po.status) ? 'Draft: not yet approved' : ['cancelled', 'rejected'].includes(po.status) ? 'Cancelled' : undefined,
    from: fromLines(b),
    to: { heading: 'Supplier', lines: [sup.name, sup.phone, sup.email, country(sup.country)].filter((x): x is string => !!x) },
    shipTo: dest && { heading: 'Deliver to', lines: [b.document_business_name, dest.name, ...split(dest.address ?? ''), dest.phone].filter((x): x is string => !!x) },
    meta: [
      ['Date', day(po.orderedAt ?? po.decidedAt ?? po.createdAt)],
      ...(po.expectedOn ? [['Delivery by', day(po.expectedOn)] as [string, string]] : []),
      ['Payment terms', terms(po.termsDays)],
      ['Currency', po.currency],
      ...(po.reference ? [['Your reference', po.reference] as [string, string]] : []),
    ],
    prices,
    lines: live.map((l) => {
      const n = name.get(l.stockItemId);
      const qty = l.quantity - l.cancelled;
      return { description: [n?.product, n?.variant].filter(Boolean).join(' — ') || `Item ${l.stockItemId}`, detail: n?.sku ? `SKU ${n.sku}` : undefined, quantity: qty, unit: m(l.unitCost), amount: m(qty * l.unitCost) };
    }),
    totals: [{ label: `Total (${po.currency})`, value: m(live.reduce((t, l) => t + (l.quantity - l.cancelled) * l.unitCost, 0)), strong: true }],
    notes: [{ heading: 'Please note', text: `Put ${po.number} on your invoice, packing list and every carton.` }],
  };
}

const SERVICE: Record<string, string> = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' };

/** Quote, or the same quote as a pro forma invoice (a request for payment before the goods are supplied). */
export async function quoteDoc(tx: Tx, id: number, proforma: boolean): Promise<Doc | null> {
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, id));
  if (!q) return null;
  const [[c], lines, b] = await Promise.all([
    q.companyId ? tx.select().from(companies).where(eq(companies.id, q.companyId)) : Promise.resolve([]),
    tx.select().from(quoteLines).where(eq(quoteLines.quoteId, id)).orderBy(asc(quoteLines.position)),
    business(tx),
  ]);
  const expired = q.validUntil < diliDay() && !['accepted', 'converted'].includes(q.status);
  const ref = `${q.number}${q.version > 1 ? ` v${q.version}` : ''}`;
  const to = [c?.name, q.customerName, ...split(c?.address ?? ''), q.customerPhone ?? c?.phone, q.customerEmail ?? c?.email, c?.taxNumber && `TIN ${c.taxNumber}`].filter((x): x is string => !!x);
  const notes: Doc['notes'] = [];
  if (proforma) {
    notes.push({ heading: 'How to pay', text: `${bankText(b)}\nPut ${q.number} in the payment reference.` });
    notes.push({ heading: 'Pro forma', text: `This is not a tax invoice. It sets out the prices of quote ${ref} so payment can be arranged; the invoice follows when the goods are supplied.` });
  }
  if (q.note) notes.push({ heading: 'Notes', text: q.note });
  return {
    title: proforma ? 'Pro forma invoice' : 'Quote',
    number: proforma ? q.number.replace(/^QT-/, 'PI-') : ref,
    status: q.status === 'draft' ? 'Draft' : q.status === 'declined' ? 'Declined' : expired ? `Expired on ${day(q.validUntil)}` : undefined,
    from: fromLines(b),
    to: { heading: proforma ? 'Bill to' : 'Prepared for', lines: to.length ? to : ['Customer'] },
    meta: [
      ['Date', day(proforma ? new Date() : q.sentAt ?? q.createdAt)],
      ['Valid until', day(q.validUntil)],
      ['Payment terms', q.termsDays ? `${q.termsDays} days on account` : 'Pay on order'],
      ...(proforma ? [['Quote', ref] as [string, string]] : []),
    ],
    prices: true,
    lines: lines.map((l) => ({
      description: l.title,
      detail: [l.sku && `SKU ${l.sku}`, l.service && (SERVICE[l.service] ?? l.service), l.note].filter(Boolean).join(' · ') || undefined,
      quantity: l.quantity, unit: amount(l.unitPriceCents), amount: amount(l.quantity * l.unitPriceCents),
    })),
    totals: [
      ...(q.discountCents > 0 ? [{ label: 'Subtotal', value: amount(q.subtotalCents) }, { label: 'Discount', value: amount(-q.discountCents) }] : []),
      { label: proforma ? 'Amount to pay' : 'Total', value: amount(q.totalCents), strong: true },
      ...(q.depositDueCents > 0 ? [{ label: 'Deposit to confirm the order', value: amount(q.depositDueCents) }] : []),
    ],
    notes,
  };
}

/** Customer invoice (numbered INV-2026-00042), with lot numbers on its lines (spec section 12). */
export async function invoiceDoc(tx: Tx, id: number): Promise<Doc | null> {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id));
  if (!inv) return null;
  const [[c], lines, [order], b] = await Promise.all([
    tx.select().from(companies).where(eq(companies.id, inv.companyId)),
    tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.id)),
    inv.orderId ? tx.select({ number: orders.number }).from(orders).where(eq(orders.id, inv.orderId)) : Promise.resolve([]),
    business(tx),
  ]);
  const due = inv.totalCents - inv.paidCents;
  const notes: Doc['notes'] = [];
  if (inv.status !== 'void' && due > 0) notes.push({ heading: 'How to pay', text: `${bankText(b)}\nPut ${inv.number} in the payment reference.` });
  if (inv.note && inv.status !== 'void') notes.push({ heading: 'Notes', text: inv.note });
  return {
    title: 'Invoice',
    number: inv.number,
    status: inv.status === 'void' ? 'Void' : inv.status === 'paid' ? 'Paid' : undefined,
    from: fromLines(b),
    to: { heading: 'Bill to', lines: [c.name, ...split(c.address ?? ''), c.phone, c.email, c.taxNumber && `TIN ${c.taxNumber}`, `Account ${c.code}`].filter((x): x is string => !!x) },
    meta: [
      ['Invoice date', day(inv.issuedOn)],
      ['Due date', day(inv.dueOn)],
      ...(inv.customerPo ? [['Your PO', inv.customerPo] as [string, string]] : []),
      ...(order?.number ? [['Order', order.number] as [string, string]] : []),
    ],
    prices: true,
    lines: lines.map((l) => ({ description: l.description, detail: l.lotCode ? `Lot ${l.lotCode}` : undefined, quantity: l.quantity, unit: amount(l.unitPriceCents), amount: amount(l.totalCents) })),
    totals: [
      ...(inv.taxCents > 0 ? [{ label: 'Subtotal', value: amount(inv.subtotalCents) }, { label: 'Tax', value: amount(inv.taxCents) }] : []),
      { label: 'Total', value: amount(inv.totalCents), strong: inv.paidCents === 0 },
      ...(inv.paidCents > 0 ? [{ label: 'Paid', value: amount(-inv.paidCents) }, { label: 'Amount due', value: amount(due), strong: true }] : []),
    ],
    notes,
  };
}
