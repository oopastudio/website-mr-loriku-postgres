// Builds the Doc for each printable document from its records, field for field as the Shopify Order Printer
// templates did. Read-only: printing never changes a document. Business and bank details come from Settings
// (PDFs: … / Invoices: …). A pro forma invoice is the quote set out as an invoice, so it has no number series
// of its own (QT-26-00012 → PI-26-00012).

import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { SETTINGS } from '@/lib/settings/defaults';
import { productImages, products, variants } from '@/modules/catalogue/schema';
import { companies, invoiceLines, invoices } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { quoteLines, quotes } from '@/modules/orders/schema';
import { customerNote } from '@/modules/orders/quotes';
import { diliDay } from '@/modules/platform/fx';
import { currencies, locations, settings } from '@/modules/platform/schema';
import { poWithLines } from '@/modules/purchasing/service';
import { supplierItems, suppliers } from '@/modules/purchasing/schema';
import { orders } from '@/modules/sales/schema';
import type { Block, Doc, Row, Thumb } from './pdf';

const KEYS = [
  'document_business_name', 'document_address', 'document_contact', 'document_tax_number',
  'document_bank_account_name', 'document_bank_account_no', 'document_bank_iban', 'document_bank_swift',
  'document_bank_name', 'document_bank_address', 'document_bank_fees',
] as const;
type Business = Record<(typeof KEYS)[number], string>;

async function business(tx: Tx): Promise<Business> {
  const rows = await tx.select().from(settings).where(inArray(settings.key, [...KEYS]));
  const got = new Map(rows.map((r) => [r.key, r.value]));
  return Object.fromEntries(KEYS.map((k) => [k, String(got.get(k) ?? SETTINGS[k].default).trim()])) as Business;
}
const split = (v: string | null | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
/** The business address: lines separated by semicolons (or by commas, in an address saved before that). */
const addressLines = (v: string) => (v.includes(';') ? v.split(';').map((x) => x.trim()).filter(Boolean) : split(v));
const present = (xs: (string | null | undefined | false)[]) => xs.filter((x): x is string => !!x);
/** Our details for the footer's Contact column: name, address, phone, email, website, tax ID. */
const contactLines = (b: Business) => present([b.document_business_name, addressLines(b.document_address).join(', '), ...split(b.document_contact), b.document_tax_number && `Tax ID: ${b.document_tax_number}`]);
const pay = (b: Business): Doc['pay'] => ({
  grid: present([b.document_bank_account_name && 'Account name', b.document_bank_account_no && 'Account no.', b.document_bank_iban && 'IBAN', b.document_bank_swift && 'Swift code'])
    .map((k) => [k, { 'Account name': b.document_bank_account_name, 'Account no.': b.document_bank_account_no, IBAN: b.document_bank_iban, 'Swift code': b.document_bank_swift }[k]!]),
  bank: present([b.document_bank_name, b.document_bank_address]),
  fees: b.document_bank_fees || undefined,
});

/** 123456 → "$1,234.56" (USD, as the templates print it) or "1,234.56 AUD", in the currency's own minor units. */
export function amount(minor: number, currency = 'USD', minorUnits = 2) {
  const v = (Math.abs(minor) / 10 ** minorUnits).toLocaleString('en-AU', { minimumFractionDigits: minorUnits, maximumFractionDigits: minorUnits });
  const sign = minor < 0 ? '-' : '';
  return currency === 'USD' ? `${sign}$${v}` : `${sign}${v} ${currency}`;
}
/** '2026-11-06' or a Date → "06 Nov 2026" (Dili), the templates' date format. */
export function day(d: string | Date | null | undefined) {
  if (!d) return '';
  const date = typeof d === 'string' ? new Date(`${d}T12:00:00Z`) : d;
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dili' });
}
const terms = (days: number | null | undefined) => (days ? `${days} days` : 'Pay on order');
const units = (groups: Row[][]) => groups.flat().filter((r) => r.kind !== 'group').reduce((t, r) => t + r.qty, 0);
const lineCount = (groups: Row[][]) => groups.flat().filter((r) => r.kind !== 'group').length;

// ---- Catalogue details for a line: product, options, SKU, photo ----

type Info = { product: string; variant: string; sku: string | null; type: string; image: string | null; priceCents: number | null };

async function variantInfo(tx: Tx, ids: (number | null)[]): Promise<Map<number, Info>> {
  const want = [...new Set(ids.filter((x): x is number => x != null))];
  if (!want.length) return new Map();
  const rows = await tx.select({ id: variants.id, productId: variants.productId, product: products.title, variant: variants.title, sku: variants.sku, type: products.productType, imageId: variants.imageId, priceCents: variants.priceCents })
    .from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, want));
  const imgs = await tx.select({ id: productImages.id, productId: productImages.productId, src: productImages.src, position: productImages.position })
    .from(productImages).where(inArray(productImages.productId, [...new Set(rows.map((r) => r.productId))])).orderBy(asc(productImages.position));
  return new Map(rows.map((r) => {
    const own = imgs.find((i) => i.productId === r.productId && i.id === r.imageId) ?? imgs.find((i) => i.productId === r.productId);
    return [r.id, { product: r.product, variant: r.variant === 'Default Title' ? '' : r.variant, sku: r.sku, type: r.type, image: own?.src ?? null, priceCents: r.priceCents }];
  }));
}

/** Small JPEG thumbnails from Shopify's CDN (it resizes and converts on request). A photo that doesn't come
 *  back within a few seconds gets the grey placeholder rather than holding up the PDF. */
async function thumbs(urls: (string | null)[]): Promise<Map<string, Thumb>> {
  const out = new Map<string, Thumb>();
  await Promise.all([...new Set(urls.filter((u): u is string => !!u))].map(async (u) => {
    try {
      const url = new URL(u.startsWith('//') ? `https:${u}` : u);
      if (url.hostname === 'cdn.shopify.com') { url.searchParams.set('width', '120'); url.searchParams.set('format', 'jpg'); }
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/jpe?g|png/.test(type)) return;
      out.set(u, { data: Buffer.from(await res.arrayBuffer()), format: type.includes('png') ? 'png' : 'jpg' });
    } catch { /* placeholder */ }
  }));
  return out;
}

// ---- Grouping, as the templates do: same product + same colour = one row, each size a row under it ----

const SIZE_WORDS = new Set('XXS,XS,S,M,L,XL,XXL,XXXL,2XL,3XL,4XL,5XL,6XL,7XL,OS,OSFA,ONE SIZE,SMALL,MEDIUM,LARGE,X-LARGE,XX-LARGE,REG,REGULAR,SHORT,LONG,TALL'.split(','));
const isSize = (p: string) => /^\d/.test(p) || SIZE_WORDS.has(p.toUpperCase());
const CUSTOM = /CUSTOM|EMBROID|DTF/i;

export type Line = { product: string; variant: string; sku?: string; supplierSku?: string; image?: string | null; custom: boolean; qty: number; unitCents: number; wasCents?: number | null; amountCents: number };

export function group(lines: Line[], money: (c: number) => string, shots: Map<string, Thumb>): Row[][] {
  type G = { key: string; first: Line; colour: string; sizes: { line: Line; size: string }[]; cust: Line[] };
  const groups: G[] = [];
  for (const l of lines) {
    if (l.custom && groups.length) { groups.at(-1)!.cust.push(l); continue; }
    const parts = l.variant.split(' / ').map((p) => p.trim()).filter(Boolean);
    const colour = parts.filter((p) => !isSize(p)).join(' / ');
    const size = parts.filter(isSize).join(' / ');
    const key = `${l.product}::${colour}`;
    const g = groups.find((x) => x.key === key && !l.custom);
    if (g) g.sizes.push({ line: l, size });
    else groups.push({ key, first: l, colour, sizes: [{ line: l, size }], cust: [] });
  }
  const price = (l: Line) => ({ unit: money(l.unitCents), was: l.wasCents && l.wasCents > l.unitCents ? money(l.wasCents) : undefined });
  const thumb = (l: Line) => (l.image ? shots.get(l.image) ?? null : null);
  return groups.map((g) => {
    const custRows = (indent: boolean): Row[] => g.cust.map((c, i) => ({ kind: 'cust', title: [c.product, c.variant].filter(Boolean).join(' - '), sku: c.sku, supplierSku: c.supplierSku, qty: c.qty, ...price(c), amount: money(c.amountCents), indent, last: indent && i === g.cust.length - 1 }));
    if (g.sizes.length === 1) {
      const { line: l, size } = g.sizes[0];
      const variant = [g.colour, size && `Size ${size}`].filter(Boolean).join(' · ');
      return [{ kind: 'item', title: l.product, variant, sku: l.sku, supplierSku: l.supplierSku, thumb: thumb(l), qty: l.qty, ...price(l), amount: money(l.amountCents) }, ...custRows(true)];
    }
    // The SKU the sizes share: everything before the last "-", when every size starts with it.
    const skus = g.sizes.map((x) => x.line.sku ?? '');
    const base = skus[0].includes('-') ? skus[0].slice(0, skus[0].lastIndexOf('-')) : '';
    const shared = base && skus.every((k) => k.startsWith(base)) ? base : undefined;
    return [
      { kind: 'group', title: g.first.product, variant: g.colour || undefined, sku: shared, thumb: thumb(g.first), qty: g.sizes.reduce((t, x) => t + x.line.qty, 0), amount: money(g.sizes.reduce((t, x) => t + x.line.amountCents, 0)) },
      ...custRows(false),
      ...g.sizes.map(({ line: l, size }, i): Row => ({ kind: 'size', title: size ? `Size ${size}` : '—', sku: l.sku, supplierSku: l.supplierSku, qty: l.qty, ...price(l), amount: money(l.amountCents), last: i === g.sizes.length - 1 })),
    ];
  });
}

// ---- The parts every document shares ----

const kvBlock = (label: string, pairs: [string, string | null | undefined][]): Block => ({ label, kv: pairs.filter((p): p is [string, string] => !!p[1]) });
function shipTo(order?: { fulfilment: string; deliveryAddress: string | null; customerName: string | null }, none = 'Collection / no shipping'): Block {
  if (order?.fulfilment === 'delivery' && order.deliveryAddress) return { label: 'Ship to', name: order.customerName ?? undefined, lines: split(order.deliveryAddress) };
  return { label: 'Ship to', lines: [order ? 'Collection / no shipping' : none] };
}

/** Fills in what's the same on every document: the summary strip (line items, units, payment terms, the
 *  amount) and the footer's contact details. */
function doc(d: Omit<Doc, 'strip' | 'contact' | 'author'> & { terms: string; amount: [string, string] }, b: Business): Doc {
  const { terms: t, amount: a, ...rest } = d;
  return {
    ...rest,
    strip: [['Line items', String(lineCount(d.groups))], ['Total units', String(units(d.groups))], ['Payment terms', t], ...(d.prices ? [a] : [])],
    contact: contactLines(b),
    author: b.document_business_name,
  };
}

// ---- Purchase order ----

/** Purchase order, to send to the supplier. prices = false for a role that can't see costs. */
export async function purchaseOrderDoc(tx: Tx, id: number, prices: boolean): Promise<Doc | null> {
  const d = await poWithLines(tx, id);
  if (!d) return null;
  const { po } = d;
  const lines = d.lines.filter((l) => l.quantity - l.cancelled > 0);
  const [[sup], [dest], [cur], b] = await Promise.all([
    tx.select().from(suppliers).where(eq(suppliers.id, po.supplierId)),
    tx.select().from(locations).where(eq(locations.id, po.destinationId)),
    tx.select({ minorUnits: currencies.minorUnits }).from(currencies).where(eq(currencies.code, po.currency)),
    business(tx),
  ]);
  const ids = lines.map((l) => l.stockItemId);
  const [items, theirs] = ids.length
    ? await Promise.all([
      tx.select({ id: stockItems.id, variantId: stockItems.variantId }).from(stockItems).where(inArray(stockItems.id, ids)),
      tx.select({ id: supplierItems.stockItemId, sku: supplierItems.supplierSku }).from(supplierItems).where(and(eq(supplierItems.supplierId, po.supplierId), inArray(supplierItems.stockItemId, ids))),
    ])
    : [[], []];
  const variantOf = new Map(items.map((i) => [i.id, i.variantId]));
  const info = await variantInfo(tx, items.map((i) => i.variantId));
  const shots = await thumbs([...info.values()].map((i) => i.image));
  const supSku = new Map(theirs.map((t) => [t.id, t.sku]));
  const m = (v: number) => amount(v, po.currency, cur?.minorUnits ?? 2);
  const total = lines.reduce((t, l) => t + (l.quantity - l.cancelled) * l.unitCost, 0);
  const groups = group(lines.map((l) => {
    const n = info.get(variantOf.get(l.stockItemId) ?? -1);
    const qty = l.quantity - l.cancelled;
    return { product: n?.product ?? `Item ${l.stockItemId}`, variant: n?.variant ?? '', sku: n?.sku ?? undefined, supplierSku: supSku.get(l.stockItemId) ?? undefined, image: n?.image, custom: CUSTOM.test(n?.type ?? ''), qty, unitCents: l.unitCost, amountCents: qty * l.unitCost };
  }), m, shots);
  return doc({
    title: 'Purchase order', numberLabel: 'PO no', number: po.number, date: day(po.orderedAt ?? po.decidedAt ?? po.createdAt),
    headExtra: present([po.expectedOn && 'Delivery by']).map((k) => [k, day(po.expectedOn)]),
    status: ['draft', 'submitted'].includes(po.status) ? 'Draft: not yet approved' : ['cancelled', 'rejected'].includes(po.status) ? 'Cancelled' : undefined,
    parties: [
      { label: 'Supplier', name: sup.name, lines: [country(sup.country)] },
      kvBlock('Supplier contact', [['Phone', sup.phone], ['Email', sup.email]]),
      { label: 'Ship to', name: dest?.name ?? b.document_business_name, lines: present([...split(dest?.address), dest?.phone]) },
    ],
    terms: po.termsDays ? `${po.termsDays} days` : 'None', amount: [`Total (${po.currency})`, m(total)],
    supplierSku: true, prices, groups,
    totals: [{ label: 'Subtotal', value: m(total) }, { label: `Total (${po.currency})`, value: m(total), kind: 'grand' }],
    notes: [
      ...present([po.reference]).map((r) => ({ label: 'Reference number', text: r, strong: true })),
      { label: 'Note', text: `Put ${po.number} on your invoice, packing list and every carton.` },
    ],
  }, b);
}

const country = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; } };

// ---- Quote and pro forma invoice ----

/** Quote, or the same quote as a pro forma invoice (a request for payment before supply). */
export async function quoteDoc(tx: Tx, id: number, proforma: boolean): Promise<Doc | null> {
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, id));
  if (!q) return null;
  const [[c], lines, [order], b] = await Promise.all([
    q.companyId ? tx.select().from(companies).where(eq(companies.id, q.companyId)) : Promise.resolve([]),
    tx.select().from(quoteLines).where(eq(quoteLines.quoteId, id)).orderBy(asc(quoteLines.position)),
    q.orderId ? tx.select().from(orders).where(eq(orders.id, q.orderId)) : Promise.resolve([]),
    business(tx),
  ]);
  const info = await variantInfo(tx, lines.map((l) => l.variantId));
  const shots = await thumbs([...info.values()].map((i) => i.image));
  const groups = group(lines.map((l) => {
    const n = l.variantId ? info.get(l.variantId) : undefined;
    return {
      // A free-text line (a website request) shows its note, e.g. the sizes, as the customer page does (QA loop 2026-12-03, SO3-9)
      product: n?.product ?? l.title, variant: n?.variant ?? l.note ?? '', sku: l.sku ?? n?.sku ?? undefined, image: n?.image,
      custom: !!l.service || CUSTOM.test(n?.type ?? ''), qty: l.quantity, unitCents: l.unitPriceCents, wasCents: n?.priceCents, amountCents: l.quantity * l.unitPriceCents,
    };
  }), (v) => amount(v), shots);

  const expired = q.validUntil < diliDay() && !['accepted', 'converted'].includes(q.status);
  const ref = `${q.number}${q.version > 1 ? ` v${q.version}` : ''}`;
  const total: [string, string] = proforma ? ['Amount due', amount(q.totalCents)] : ['Total (USD)', amount(q.totalCents)];
  return doc({
    title: proforma ? 'Pro forma invoice' : 'Quote', numberLabel: proforma ? 'Pro forma no' : 'Quote no',
    number: proforma ? q.number.replace(/^QT-/, 'PI-') : ref,
    date: day(proforma ? new Date() : q.sentAt ?? q.createdAt), headExtra: [['Valid until', day(q.validUntil)]],
    status: q.status === 'draft' ? 'Draft' : q.status === 'declined' ? 'Declined' : expired ? `Expired on ${day(q.validUntil)}` : undefined,
    parties: [
      { label: 'Bill to', name: c?.name ?? q.customerName ?? 'Customer', lines: present([c && q.customerName && `Attn: ${q.customerName}`, ...split(c?.address)]) },
      kvBlock('Customer contact', [['Name', q.customerName ?? c?.name], ['Phone', q.customerPhone ?? c?.phone], ['Email', q.customerEmail ?? c?.email]]),
      shipTo(order, 'To be confirmed'),
    ],
    terms: terms(q.termsDays), amount: total, supplierSku: false, prices: true, groups,
    totals: [
      { label: 'Subtotal', value: amount(q.subtotalCents) },
      ...(q.discountCents > 0 ? [{ label: 'Discount', value: amount(-q.discountCents) }] : []),
      { label: 'Total (USD)', value: amount(q.totalCents), kind: 'grand' },
      ...(q.depositDueCents > 0 ? [{ label: 'Deposit to confirm', value: amount(q.depositDueCents) }] : []),
      ...(proforma ? [{ label: 'Amount due', value: amount(q.totalCents), kind: 'due' as const }] : []),
    ],
    notes: [
      ...present([customerNote(q.note)]).map((t) => ({ label: 'Note', text: t })), // staff part left off (QA loop 2026-12-03, S2-5)
      ...(proforma ? [{ label: 'Reference number', text: ref, strong: true }, { label: 'Pro forma', text: 'Not a tax invoice. The invoice follows when the goods are supplied.' }] : []),
    ],
    pay: proforma ? pay(b) : undefined,
  }, b);
}

// ---- Invoice ----

/** Customer invoice (numbered INV-2026-00042), with lot numbers on its lines (spec section 12). */
export async function invoiceDoc(tx: Tx, id: number): Promise<Doc | null> {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id));
  if (!inv) return null;
  const [[c], lines, [order], b] = await Promise.all([
    tx.select().from(companies).where(eq(companies.id, inv.companyId)),
    tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.id)),
    inv.orderId ? tx.select().from(orders).where(eq(orders.id, inv.orderId)) : Promise.resolve([]),
    business(tx),
  ]);
  const info = await variantInfo(tx, lines.map((l) => l.variantId));
  const shots = await thumbs([...info.values()].map((i) => i.image));
  const groups = group(lines.map((l) => {
    const n = l.variantId ? info.get(l.variantId) : undefined;
    const sku = present([n?.sku, l.lotCode && `Lot ${l.lotCode}`]).join(' · ') || undefined;
    return {
      product: n?.product ?? l.description, variant: n?.variant ?? '', sku, image: n?.image, custom: CUSTOM.test(n?.type ?? ''),
      qty: l.quantity, unitCents: l.unitPriceCents, wasCents: n?.priceCents, amountCents: l.totalCents,
    };
  }), (v) => amount(v), shots);
  const due = inv.status === 'void' ? 0 : inv.totalCents - inv.paidCents;
  const rate = inv.subtotalCents > 0 ? Math.round((inv.taxCents / inv.subtotalCents) * 100) : 0;
  return doc({
    title: 'Invoice', numberLabel: 'Invoice no', number: inv.number, date: day(inv.issuedOn),
    headExtra: present([inv.dueOn && 'Due date', inv.customerPo && 'PO / Ref']).map((k) => [k, k === 'Due date' ? day(inv.dueOn) : inv.customerPo!]),
    status: inv.status === 'void' ? 'Void' : inv.status === 'paid' ? 'Paid' : undefined,
    parties: [
      { label: 'Bill to', name: c.name, lines: split(c.address) },
      kvBlock('Customer contact', [['Name', order?.customerName ?? c.name], ['Phone', order?.customerPhone ?? c.phone], ['Email', order?.customerEmail ?? c.email]]),
      shipTo(order),
    ],
    terms: terms(c.paymentTermsDays), amount: ['Amount due', amount(due)], supplierSku: false, prices: true, groups,
    totals: [
      { label: 'Subtotal', value: amount(inv.subtotalCents) },
      ...(inv.taxCents > 0 ? [{ label: `Tax (${rate}%)`, value: amount(inv.taxCents) }] : []),
      { label: 'Total (USD)', value: amount(inv.totalCents), kind: 'grand' },
      ...(inv.paidCents > 0 ? [{ label: 'Paid', value: amount(-inv.paidCents) }] : []),
      { label: 'Amount due', value: amount(due), kind: 'due' },
    ],
    notes: [
      ...present([inv.status !== 'void' && inv.note]).map((t) => ({ label: 'Note', text: t })),
      ...present([inv.customerPo ?? order?.number]).map((t) => ({ label: 'Reference number', text: t, strong: true })),
    ],
    pay: inv.status === 'void' ? undefined : pay(b),
  }, b);
}
