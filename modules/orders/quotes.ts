// Quotes (spec section 12 "Quotes"): built by Sales Staff, Manager or Owner (quote.create), sent as a
// link by email, accepted online. Each change makes a new version of the same number; only the latest
// sent version can be accepted, until it expires. Accepting turns it into an order at the quoted prices.
// A discount or a price under list from someone whose role needs approval is approved before the first send.

import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { writeAudit } from '@/lib/audit';
import { affectedRows, withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { randomToken, sha256 } from '@/lib/crypto';
import { decide, requirePermission, type Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { consumeApproval, notify } from '@/modules/approvals/service';
import { variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { normalisePhone } from '@/modules/portal/auth';
import { settingNumber } from '@/modules/purchasing/service';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { commitOrder } from './checkout';
import { portalLocationId } from './pricing';
import { quoteLines, quotes, type Quote } from './schema';

export class QuoteError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new QuoteError(m); };

export type QuoteInput = {
  companyId?: number | null; accountId?: number | null; customerName?: string; customerPhone?: string; customerEmail?: string;
  lines: { variantId?: number | null; title: string; sku?: string | null; quantity: number; unitPriceCents: number; service?: string | null; note?: string | null }[];
  termsDays?: number | null; validUntil?: string; discountCents?: number; depositDueCents?: number; note?: string;
};

function check(input: QuoteInput) {
  const lines = input.lines.filter((l) => l.title.trim() && l.quantity > 0);
  if (!lines.length) fail('Add at least one line.');
  if (lines.some((l) => !Number.isInteger(l.quantity) || !Number.isInteger(l.unitPriceCents) || l.unitPriceCents < 0)) fail('Quantities are whole numbers and prices in cents.');
  if (!input.companyId && !input.customerName?.trim()) fail('Choose an account or enter the customer’s name.');
  if (input.customerPhone && !normalisePhone(input.customerPhone)) fail('Enter a phone number like 7723 4567.');
  if (input.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail.trim())) fail('Enter an email address like name@example.com.');
  if (input.validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(input.validUntil) || input.validUntil < diliDay())) fail('The quote must be valid until today or later.');
  return lines;
}

async function writeVersion(tx: Tx, actor: Actor, number: string, version: number, input: QuoteInput) {
  const lines = check(input);
  const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
  const discount = Math.round(input.discountCents ?? 0);
  if (discount < 0 || discount > subtotal) fail('The discount must be between nothing and the quote’s subtotal.');
  if ((input.depositDueCents ?? 0) > subtotal - discount) fail('The deposit can’t be more than the quote.');
  if (input.termsDays && input.companyId) {
    const [c] = await tx.select().from(companies).where(eq(companies.id, input.companyId));
    if (!c || c.creditLimitCents <= 0) fail('This account has no payment terms; quote it as pay on order.');
  }
  const validUntil = input.validUntil ?? addDays(diliDay(), await settingNumber(tx, 'quote_valid_days', 14));
  const [{ id: quoteId }] = await tx.insert(quotes).values({
    organisationId: actor.organisationId, number, version, companyId: input.companyId ?? null, accountId: input.accountId ?? null, customerName: input.customerName?.trim() || null,
    customerPhone: input.customerPhone ? normalisePhone(input.customerPhone) : null, customerEmail: input.customerEmail?.trim().toLowerCase() || null, validUntil, termsDays: input.termsDays ?? null, subtotalCents: subtotal, discountCents: discount, totalCents: subtotal - discount,
    depositDueCents: Math.max(0, input.depositDueCents ?? 0), note: input.note?.trim() || null, accessToken: sha256(randomToken()), createdBy: actor.staffId,
  }).$returningId();
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId));
  await tx.insert(quoteLines).values(lines.map((l, i) => ({ organisationId: actor.organisationId, quoteId: q.id, position: i + 1, variantId: l.variantId ?? null, title: l.title.trim(), sku: l.sku ?? null, quantity: l.quantity, unitPriceCents: l.unitPriceCents, service: l.service ?? null, note: l.note?.trim() || null })));
  return q;
}

export async function createQuote(actor: Actor, input: QuoteInput) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const { number } = await allocate(tx, actor.organisationId, 'quote');
    const q = await writeVersion(tx, actor, number, 1, input);
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.create', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { number, total: q.totalCents } });
    return q;
  }, actor.organisationId);
}

/** A change makes the next version; the old versions stay as they were sent. */
export async function reviseQuote(actor: Actor, quoteId: number, input: QuoteInput) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q) return fail('Quote not found.');
    const [latest] = await tx.select().from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (['accepted', 'converted'].includes(latest.status)) fail('This quote was accepted; it can’t change now.');
    if (latest.status === 'draft') {
      // An unsent draft is edited in place
      await tx.delete(quoteLines).where(eq(quoteLines.quoteId, latest.id));
      await tx.delete(quotes).where(eq(quotes.id, latest.id));
      const v = await writeVersion(tx, actor, q.number, latest.version, input);
      return v;
    }
    const v = await writeVersion(tx, actor, q.number, latest.version + 1, input);
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.revise', actorStaffId: actor.staffId, entityType: 'quote', entityId: v.id, after: { number: q.number, version: v.version, total: v.totalCents } });
    return v;
  }, actor.organisationId);
}

/** What a version gives away: its discount, and any catalogue line priced under its list price. */
export async function concession(tx: Tx, q: Quote) {
  const lines = await tx.select({ quantity: quoteLines.quantity, unit: quoteLines.unitPriceCents, list: sql<number | null>`coalesce(${variants.priceCents}, round(${variants.price} * 100))`.mapWith(Number) })
    .from(quoteLines).leftJoin(variants, eq(variants.id, quoteLines.variantId)).where(eq(quoteLines.quoteId, q.id));
  const below = lines.reduce((n, l) => n + (l.list != null ? Math.max(0, l.list - l.unit) * l.quantity : 0), 0);
  return { discount: q.discountCents, below, total: q.discountCents + below };
}

/** Whether this person needs a Manager's approval to send a version: discounts and prices under list go
 *  through approval for Sales Staff (matrix discount.apply and sale.custom_item). */
export function needsApproval(actor: Actor, c: { discount: number; below: number }) {
  return (c.discount > 0 && decide(actor, 'discount.apply').outcome !== 'allow') || (c.below > 0 && decide(actor, 'sale.custom_item').outcome !== 'allow');
}

/** The approved request for this version, if any (one per version: a new version needs a new approval). */
export async function quoteApproval(tx: Tx, q: Quote, staffId: number) {
  const [r] = await tx.select().from(approvalRequests).where(and(eq(approvalRequests.type, 'discount'), eq(approvalRequests.refType, 'quote'), eq(approvalRequests.refId, String(q.id)), eq(approvalRequests.requestedBy, staffId)))
    .orderBy(desc(approvalRequests.id)).limit(1);
  return r ?? null;
}

/** Sends the latest version as a link by email; returns the link path (the token is shown once). */
export async function sendQuote(actor: Actor, quoteId: number) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q) return fail('Quote not found.');
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (latest.id !== q.id) fail('Send the latest version.');
    if (!['draft', 'sent'].includes(q.status)) fail(`This quote is ${q.status}.`);
    // The first send of a version spends the approval for what it gives away
    const given = await concession(tx, q);
    if (q.status === 'draft' && needsApproval(actor, given)) {
      const a = await quoteApproval(tx, q, actor.staffId);
      if (!a || !['approved', 'approved_with_changes'].includes(a.status)) fail(`This quote gives $${(given.total / 100).toFixed(2)} off the list price, which needs a Manager’s approval. Ask for one first.`);
      await consumeApproval(tx, actor.organisationId, a!.id, { type: 'discount', refType: 'quote', refId: String(q.id), amountCents: given.total, staffId: actor.staffId });
    }
    const token = randomToken();
    await tx.update(quotes).set({ status: 'sent', sentAt: new Date(), accessToken: sha256(token) }).where(eq(quotes.id, q.id));
    const [c] = q.companyId ? await tx.select().from(companies).where(eq(companies.id, q.companyId)) : [];
    const to = q.customerEmail ?? c?.email ?? null;
    const path = `/quote/${token}`;
    if (to) await enqueue(tx, actor.organisationId, 'email.send', { to, template: 'quote_sent', params: { number: q.number, version: q.version, total: (q.totalCents / 100).toFixed(2), validUntil: q.validUntil, link: path } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.send', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { to } });
    return { path };
  }, actor.organisationId);
}

/** The quote behind a link, with its lines and whether it can still be accepted. */
export async function quoteByToken(token: string) {
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token)));
    if (!q) return null;
    const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.position));
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    const expired = q.validUntil < diliDay();
    return { quote: q, lines, superseded: latest.id !== q.id, expired, acceptable: q.status === 'sent' && latest.id === q.id && !expired };
  });
}

/** The customer accepts from the link: the quote becomes an order at the quoted prices. */
export async function acceptQuote(token: string, input: { name: string; phone?: string; email?: string; fulfilment: 'pickup' | 'delivery'; deliveryAddress?: string; clientPo?: string }) {
  if (!input.name.trim()) fail('Enter your name.');
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) fail('Enter an email address like name@example.com.');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token))).for('update');
    if (!q) return fail('This link isn’t valid.');
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (latest.id !== q.id) fail('There is a newer version of this quote. Open the latest link.');
    if (q.status !== 'sent') fail(`This quote is ${q.status}.`);
    if (q.validUntil < diliDay()) fail(`This quote expired on ${q.validUntil}. Ask us for a new one.`);
    if (input.fulfilment === 'delivery' && !input.deliveryAddress?.trim()) fail('Enter the delivery address.');
    const order = await convert(tx, q, { name: input.name.trim(), phone: input.phone ? normalisePhone(input.phone) : null, email: input.email?.trim().toLowerCase() || null, fulfilment: input.fulfilment, deliveryAddress: input.deliveryAddress?.trim() || null, clientPo: input.clientPo?.trim() || null });
    await tx.update(quotes).set({ status: 'converted', decidedAt: new Date(), orderId: order.id }).where(eq(quotes.id, q.id));
    await notify(tx, q.organisationId, [q.createdBy], { type: 'quote.accepted', title: `${q.number} accepted: order ${order.number}`, href: `/admin/orders/${order.id}`, refType: 'order', refId: order.id });
    await writeAudit(tx, { organisationId: q.organisationId, action: 'quote.accept', entityType: 'quote', entityId: q.id, after: { order: order.number, by: input.name.trim() } });
    return order;
  });
}

export async function declineQuote(token: string, note?: string) {
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token))).for('update');
    if (!q || q.status !== 'sent') return fail('This quote can’t be declined now.');
    await tx.update(quotes).set({ status: 'declined', decidedAt: new Date(), note: note ? `${q.note ? `${q.note}\n` : ''}Declined: ${note}` : q.note }).where(eq(quotes.id, q.id));
    await notify(tx, q.organisationId, [q.createdBy], { type: 'quote.declined', title: `${q.number} was declined`, body: note, href: `/admin/quotes/${q.id}`, refType: 'quote', refId: q.id });
    await writeAudit(tx, { organisationId: q.organisationId, action: 'quote.decline', entityType: 'quote', entityId: q.id, after: { note } });
  });
}

/** Staff convert a quote the customer accepted by phone or in person. */
export async function convertQuote(actor: Actor, quoteId: number, input: { fulfilment: 'pickup' | 'delivery'; deliveryAddress?: string; clientPo?: string }) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q || !['sent', 'accepted'].includes(q.status)) return fail('Only a sent quote can be converted.');
    if (q.validUntil < diliDay()) fail(`This quote expired on ${q.validUntil}. Revise it first.`);
    const order = await convert(tx, q, { name: q.customerName ?? '', phone: q.customerPhone, email: q.customerEmail, fulfilment: input.fulfilment, deliveryAddress: input.deliveryAddress?.trim() || null, clientPo: input.clientPo?.trim() || null }, actor.staffId);
    await tx.update(quotes).set({ status: 'converted', decidedAt: new Date(), orderId: order.id }).where(eq(quotes.id, q.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.convert', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { order: order.number } });
    return order;
  }, actor.organisationId);
}

async function convert(tx: Tx, q: Quote, who: { name: string; phone: string | null; email: string | null; fulfilment: 'pickup' | 'delivery'; deliveryAddress: string | null; clientPo: string | null }, staffId: number | null = null) {
  const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.position));
  const [c] = q.companyId ? await tx.select().from(companies).where(eq(companies.id, q.companyId)) : [];
  const locationId = await portalLocationId(tx);
  const { number } = await allocate(tx, q.organisationId, 'order');
  const terms = !!q.termsDays && !!c;
  const [{ id: orderId }] = await tx.insert(orders).values({
    organisationId: q.organisationId, clientId: randomUUID(), number, channel: 'staff', locationId, staffId, customerName: who.name || c?.name || null, customerPhone: who.phone ?? c?.phone ?? null, customerEmail: who.email ?? q.customerEmail ?? c?.email ?? null,
    accountId: q.accountId, companyId: q.companyId, quoteId: q.id, clientPo: who.clientPo, paymentMethod: terms ? 'terms' : 'bank_transfer', fulfilment: who.fulfilment, deliveryAddress: who.deliveryAddress,
    depositDueCents: q.depositDueCents, subtotalCents: q.subtotalCents, discountCents: q.discountCents, totalCents: q.totalCents, createdAt: new Date(),
  }).$returningId();
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const variantIds = lines.map((l) => l.variantId).filter((x): x is number => x != null);
  const sis = variantIds.length ? await tx.select().from(stockItems).where(sql`${stockItems.variantId} in (${sql.join(variantIds.map((v) => sql`${v}`), sql`, `)})`) : [];
  // The quote's discount is spread over the lines by value, the last line taking the rounding, so the lines add up
  // to the order total (invoices and returns are built from the lines)
  let left = q.discountCents;
  await tx.insert(orderLines).values(lines.map((l, i) => {
    const si = sis.find((s) => s.variantId === l.variantId);
    const gross = l.quantity * l.unitPriceCents;
    const share = i === lines.length - 1 ? left : Math.min(left, Math.round((q.discountCents * gross) / Math.max(1, q.subtotalCents)));
    left -= share;
    return { organisationId: q.organisationId, orderId: order.id, position: l.position, variantId: l.variantId, stockItemId: si?.tracked ? si.id : null, title: l.title, sku: l.sku, quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: share, totalCents: gross - share, costCents: (si?.avgCostCents ?? 0) * l.quantity, service: l.service };
  }));
  await commitOrder(tx, order, staffId);
  if (!terms) await tx.insert(payments).values({ organisationId: q.organisationId, orderId: order.id, method: 'bank_transfer', kind: q.depositDueCents ? 'deposit' : 'payment', amountCents: q.depositDueCents || q.totalCents, status: 'awaiting', reference: number, staffId, createdAt: new Date() });
  if (order.customerEmail) await enqueue(tx, q.organisationId, 'email.send', { to: order.customerEmail, template: 'order_received', params: { number, total: (q.totalCents / 100).toFixed(2), method: order.paymentMethod, deposit: (q.depositDueCents / 100).toFixed(2) } });
  return order;
}

/** Daily: sent quotes past their date become expired. */
export async function expireQuotes(tx: Tx, today = diliDay()) {
  return affectedRows(await tx.update(quotes).set({ status: 'expired' }).where(and(eq(quotes.status, 'sent'), lt(quotes.validUntil, today))));
}
