// Delivery dockets and proof of delivery (spec section 12 "Delivery dockets"). A docket lists what goes
// out for one order: draft → dispatched (the committed stock leaves) → delivered, signed on the driver's
// phone, which works offline and sends the record when it reconnects (idempotent on the device's id).
// Anything short, damaged or refused at the door opens a return and tells the Manager. Companies are
// invoiced per docket or per order, as their account says.

import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { idempotent } from '@/lib/idempotency';
import { withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { companies, invoiceLines, invoices } from '@/modules/customers/schema';
import { applyMovement } from '@/modules/inventory/service';
import { lots } from '@/modules/inventory/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { settingNumber } from '@/modules/purchasing/service';
import { orderLines, orders, type Order } from '@/modules/sales/schema';
import { deliveryDockets, docketLines, returnLines, returns } from './schema';
import { unpaidBlock } from './unpaid';

export class FulfilmentError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new FulfilmentError(m); };

type LotUse = { lotId: number; quantity: number };

/** Takes `qty` units from a line's committed lots, first lot first. */
function splitLots(from: LotUse[], qty: number): { taken: LotUse[]; left: LotUse[] } {
  const taken: LotUse[] = [], left: LotUse[] = [];
  let need = qty;
  for (const u of from) {
    const t = Math.min(need, u.quantity);
    if (t > 0) taken.push({ lotId: u.lotId, quantity: t });
    if (u.quantity - t > 0) left.push({ lotId: u.lotId, quantity: u.quantity - t });
    need -= t;
  }
  return { taken, left };
}

// ---- Invoices for company orders ----

/**
 * Raises the invoice for an order on terms: for the given dockets (what they delivered, less exceptions)
 * or, with no dockets, for the whole order. Gap-free INV- number; due after the account's terms.
 */
export async function invoiceOrder(tx: Tx, order: Order, staffId: number, docketIds: number[]) {
  if (!order.companyId) return null;
  const [c] = await tx.select().from(companies).where(eq(companies.id, order.companyId));
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)).orderBy(asc(orderLines.position));
  let qtyOf = new Map(lines.map((l) => [l.id, l.quantity]));
  if (docketIds.length) {
    const dl = await tx.select().from(docketLines).where(inArray(docketLines.docketId, docketIds));
    qtyOf = new Map();
    for (const d of dl) qtyOf.set(d.orderLineId, (qtyOf.get(d.orderLineId) ?? 0) + d.quantity - d.exceptionQuantity);
  }
  const lotIds = [...new Set(lines.flatMap((l) => (l.lots ?? []).map((u) => u.lotId)))];
  const lotCodes = new Map((lotIds.length ? await tx.select({ id: lots.id, code: lots.code }).from(lots).where(inArray(lots.id, lotIds)) : []).map((r) => [r.id, r.code]));
  const rows = lines.flatMap((l) => {
    const q = qtyOf.get(l.id) ?? 0;
    if (q <= 0) return [];
    const total = Math.round((l.totalCents * q) / l.quantity);
    return [{ description: l.title, variantId: l.variantId, lotCode: (l.lots ?? []).map((u) => lotCodes.get(u.lotId)).filter(Boolean).join(', ').slice(0, 40) || null, quantity: q, unitPriceCents: Math.round(total / q), totalCents: total }];
  });
  // Delivery fee goes on the first invoice for the order
  const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(invoices).where(and(eq(invoices.orderId, order.id), ne(invoices.status, 'void')));
  if (!n && order.deliveryFeeCents) rows.push({ description: 'Delivery', variantId: null, lotCode: null, quantity: 1, unitPriceCents: order.deliveryFeeCents, totalCents: order.deliveryFeeCents });
  if (!rows.length) return null;
  const subtotal = rows.reduce((s, r) => s + r.totalCents, 0);
  const tax = Math.round((subtotal * (await settingNumber(tx, 'sales_tax_rate_percent', 0))) / 100);
  const issuedOn = diliDay();
  const { number } = await allocate(tx, order.organisationId, 'invoice');
  const [{ id: invId }] = await tx.insert(invoices).values({
    organisationId: order.organisationId, number, companyId: order.companyId, orderId: order.id, docketIds, customerPo: order.clientPo, issuedOn, dueOn: addDays(issuedOn, c.paymentTermsDays),
    subtotalCents: subtotal, taxCents: tax, totalCents: subtotal + tax, createdBy: staffId,
  }).$returningId();
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invId));
  await tx.insert(invoiceLines).values(rows.map((r) => ({ organisationId: order.organisationId, invoiceId: inv.id, ...r })));
  if (c.email) await enqueue(tx, order.organisationId, 'email.send', { to: c.email, template: 'invoice_issued', params: { number, order: order.number, total: ((subtotal + tax) / 100).toFixed(2), due: inv.dueOn } });
  await writeAudit(tx, { organisationId: order.organisationId, action: 'invoice.create', actorStaffId: staffId, entityType: 'invoice', entityId: inv.id, after: { number, order: order.number, docketIds, total: inv.totalCents } });
  return inv;
}

// ---- Dockets ----

export type DocketInput = { orderId: number; lines: { orderLineId: number; quantity: number }[]; packages?: number; deliveryAddress?: string | null; idempotencyKey?: string };

/** Packs part or all of an order's committed stock onto a draft docket. */
export async function createDocket(actor: Actor, input: DocketInput) {
  requirePermission(actor, 'order.pick_pack_dispatch');
  const want = input.lines.filter((l) => l.quantity > 0);
  if (!want.length) fail('Choose what goes on the docket.');
  // A wrong package count is refused, not quietly saved as 1 (29 Nov test, R2-L4)
  if (input.packages != null && (!Number.isInteger(input.packages) || input.packages < 1)) fail('Packages must be a whole number, 1 or more.');
  return withOrg(async (tx) => {
    // A second click of Create docket gets the docket the first one made, not an error (QA loop 2026-12-03, L1 O-11)
    const { idempotencyKey, ...request } = input;
    if (idempotencyKey) return (await idempotent(tx, actor.organisationId, 'docket.create', idempotencyKey, request, () => insertDocket(tx, actor, input, want))).result;
    return insertDocket(tx, actor, input, want);
  }, actor.organisationId);
}

async function insertDocket(tx: Tx, actor: Actor, input: DocketInput, want: DocketInput['lines']) {
  {
    const [o] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).for('update');
    if (!o || o.status !== 'open') return fail('Only an open order can go out on a docket.');
    if (o.approval !== 'none') fail('This order is still waiting for approval.');
    // (Han, 3 Dec 2026: unpaid orders don't leave) No docket until it is paid, on terms, or released by a Manager
    const unpaid = await unpaidBlock(tx, o, 'docket');
    if (unpaid) fail(unpaid);
    const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
    const onDraft = await tx.select({ id: docketLines.orderLineId, q: sql<number>`sum(${docketLines.quantity})`.mapWith(Number) }).from(docketLines).innerJoin(deliveryDockets, eq(deliveryDockets.id, docketLines.docketId))
      .where(and(eq(deliveryDockets.orderId, o.id), eq(deliveryDockets.status, 'draft'))).groupBy(docketLines.orderLineId);
    for (const w of want) {
      const l = lines.find((x) => x.id === w.orderLineId) ?? fail('That line isn’t on this order.');
      const free = (l.stockItemId ? l.committed : l.quantity - l.fulfilled) - (onDraft.find((d) => d.id === l.id)?.q ?? 0);
      if (w.quantity > free) fail(`${l.title}: only ${free} ready to send.`);
    }
    const { number } = await allocate(tx, actor.organisationId, 'docket');
    const [{ id: docketId }] = await tx.insert(deliveryDockets).values({
      organisationId: actor.organisationId, number, orderId: o.id, companyId: o.companyId, addressId: o.addressId, deliveryAddress: input.deliveryAddress?.trim() || o.deliveryAddress, clientPo: o.clientPo, tenderId: o.tenderId,
      packages: Math.max(1, input.packages ?? 1), createdBy: actor.staffId,
    }).$returningId();
    const [d] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, docketId));
    await tx.insert(docketLines).values(want.map((w) => ({ organisationId: actor.organisationId, docketId: d.id, orderLineId: w.orderLineId, quantity: w.quantity })));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'docket.create', actorStaffId: actor.staffId, entityType: 'docket', entityId: d.id, after: { number, order: o.number, lines: want } });
    return d;
  }
}

/** The docket leaves: its stock moves out of committed, lot by lot, and the customer is told. */
export async function dispatchDocket(actor: Actor, docketId: number, input: { vehicle?: string } = {}) {
  requirePermission(actor, 'order.pick_pack_dispatch');
  return withOrg(async (tx) => {
    const [d] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, docketId)).for('update');
    if (!d || d.status !== 'draft') return fail('Only a draft docket can be dispatched.');
    const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).for('update');
    if (o.status !== 'open') fail(`The order is ${o.status}.`);
    // (Han, 3 Dec 2026: unpaid orders don't leave) ORD-26-00404 was dispatched with $79.60 owed (QA loop 2026-12-03, L1-O1)
    const unpaid = await unpaidBlock(tx, o, 'dispatch');
    if (unpaid) fail(unpaid);
    const dl = await tx.select().from(docketLines).where(eq(docketLines.docketId, d.id));
    const moves: Parameters<typeof applyMovement>[2] = [];
    for (const x of dl) {
      const [l] = await tx.select().from(orderLines).where(eq(orderLines.id, x.orderLineId)).for('update');
      if (l.stockItemId) {
        if (x.quantity > l.committed) fail(`${l.title}: only ${l.committed} still committed.`);
        const { taken, left } = splitLots(l.lots ?? [], x.quantity);
        for (const u of taken) moves.push({ stockItemId: l.stockItemId, locationId: o.locationId, lotId: u.lotId, deltas: { committed: -u.quantity } });
        await tx.update(docketLines).set({ lots: taken }).where(eq(docketLines.id, x.id));
        await tx.update(orderLines).set({ committed: l.committed - x.quantity, fulfilled: l.fulfilled + x.quantity, lots: left }).where(eq(orderLines.id, l.id));
      } else {
        await tx.update(orderLines).set({ fulfilled: l.fulfilled + x.quantity }).where(eq(orderLines.id, l.id));
      }
    }
    if (moves.length) await applyMovement(tx, { organisationId: actor.organisationId, reason: 'fulfilled', staffId: actor.staffId, refType: 'docket', refId: d.number }, moves);
    await tx.update(deliveryDockets).set({ status: 'dispatched', dispatchedBy: actor.staffId, dispatchedAt: new Date(), vehicle: input.vehicle?.trim() || null }).where(eq(deliveryDockets.id, d.id));
    const remaining = await tx.select({ n: sql<number>`sum(${orderLines.quantity} - ${orderLines.fulfilled} - ${orderLines.returned})`.mapWith(Number) }).from(orderLines).where(eq(orderLines.orderId, o.id));
    await tx.update(orders).set({ fulfilmentStatus: (remaining[0]?.n ?? 0) > 0 ? 'partially_fulfilled' : 'fulfilled' }).where(eq(orders.id, o.id));
    if (o.customerEmail) await enqueue(tx, actor.organisationId, 'email.send', { to: o.customerEmail, template: 'docket_dispatched', params: { number: o.number, docket: d.number } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'docket.dispatch', actorStaffId: actor.staffId, entityType: 'docket', entityId: d.id, after: { vehicle: input.vehicle } });
  }, actor.organisationId);
}

export type DeliveryRecord = {
  clientId: string; // the device's id for this record; a resend with the same id changes nothing
  receivedByName: string;
  signature: string;
  photos?: string[];
  deliveredAt?: string; // ISO time on the device when it was signed
  notes?: string;
  exceptions?: { docketLineId: number; type: 'short' | 'damaged' | 'refused'; quantity: number; note?: string }[];
};

const EXCEPTION_REASON = { short: 'wrong_item', damaged: 'faulty', refused: 'change_of_mind' } as const;

/** Proof of delivery from the driver's phone (online or synced later). */
export async function recordDelivery(actor: Actor, docketId: number, input: DeliveryRecord) {
  requirePermission(actor, 'delivery.record');
  if (!input.receivedByName.trim()) fail('Enter the name of the person who received it.');
  if (!input.signature) fail('Ask them to sign.');
  return withOrg(async (tx) => {
    const [d] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, docketId)).for('update');
    if (!d) return fail('Docket not found.');
    if (d.clientId === input.clientId) return { docket: d, duplicate: true, returnId: null as number | null };
    if (d.status !== 'dispatched') fail(d.status.startsWith('delivered') ? 'This docket was already signed for on another device.' : 'Dispatch the docket before recording delivery.');
    // (Han, 3 Dec 2026: unpaid orders don't leave) A docket that left before the rule, or before a payment bounced, isn't signed off unpaid
    {
      const [ord] = await tx.select().from(orders).where(eq(orders.id, d.orderId));
      const unpaid = await unpaidBlock(tx, ord, 'sign');
      if (unpaid) fail(unpaid);
    }
    const dl = await tx.select().from(docketLines).where(eq(docketLines.docketId, d.id));
    const ex = (input.exceptions ?? []).filter((e) => e.quantity > 0);
    const perLine = new Map<number, number>();
    for (const e of ex) perLine.set(e.docketLineId, (perLine.get(e.docketLineId) ?? 0) + e.quantity);
    for (const [lineId, n] of perLine) if (n > (dl.find((x) => x.id === lineId)?.quantity ?? 0)) fail('Exceptions on an item can’t add up to more than was sent.');
    if (new Set(ex.map((e) => e.docketLineId)).size !== ex.length) fail('Record one exception per item.');
    if (input.deliveredAt && new Date(input.deliveredAt).getTime() > Date.now() + 10 * 60_000) fail('The delivery time is in the future. Check the phone’s clock.');
    for (const e of ex) {
      const line = dl.find((x) => x.id === e.docketLineId) ?? fail('That item isn’t on this docket.');
      if (e.quantity > line.quantity) fail('An exception can’t be more than was sent.');
      await tx.update(docketLines).set({ exceptionType: e.type, exceptionQuantity: e.quantity, note: e.note?.trim() || null }).where(eq(docketLines.id, line.id));
      line.exceptionQuantity = e.quantity;
    }
    const at = input.deliveredAt ? new Date(input.deliveredAt) : new Date();
    const status = ex.length ? 'delivered_with_exceptions' : 'delivered';
    const condition = ex.some((e) => e.type === 'damaged') ? 'damaged' : ex.length ? 'short' : 'all_correct';
    await tx.update(deliveryDockets).set({ status, deliveredAt: Number.isNaN(at.getTime()) ? new Date() : at, recordedBy: actor.staffId, receivedByName: input.receivedByName.trim(), signature: input.signature, photos: input.photos ?? [], condition, notes: input.notes?.trim() || null, clientId: input.clientId })
      .where(eq(deliveryDockets.id, d.id));
    const [upd] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, d.id));
    const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId)).for('update');

    // Exceptions open a return for the Manager to settle
    let returnId: number | null = null;
    if (ex.length) {
      const { number } = await allocate(tx, actor.organisationId, 'return');
      const [r] = await tx.insert(returns).values({ organisationId: actor.organisationId, number, orderId: o.id, locationId: o.locationId, status: 'open', source: 'docket', refundTo: 'original', docketId: d.id, note: `From ${d.number} at delivery`, requestedBy: actor.staffId, accountId: o.accountId }).$returningId();
      returnId = r.id;
      // On account nothing is paid back: the invoice covers only what was accepted
      const onAccount = o.paymentMethod === 'terms' && !!o.companyId;
      let refundCents = 0;
      // Nothing is paid back beyond what was actually paid (a bank transfer still awaiting pays nothing back)
      let refundable = onAccount ? 0 : Math.max(0, o.paidCents);
      for (const e of ex) {
        const line = dl.find((x) => x.id === e.docketLineId)!;
        const [ol] = await tx.select().from(orderLines).where(eq(orderLines.id, line.orderLineId));
        const cents = Math.min(refundable, Math.round((ol.totalCents * e.quantity) / ol.quantity));
        refundable -= cents;
        refundCents += cents;
        await tx.insert(returnLines).values({ organisationId: actor.organisationId, returnId: r.id, orderLineId: ol.id, quantity: e.quantity, reason: EXCEPTION_REASON[e.type], lotId: line.lots[0]?.lotId ?? null, refundCents: cents });
      }
      await tx.update(returns).set({ refundCents }).where(eq(returns.id, r.id)); // what the return pays back is the sum of its lines
      await notify(tx, actor.organisationId, await staffWithRoles(tx, ['owner', 'manager'], o.locationId), { type: 'docket.exception', title: `${d.number}: ${ex.map((e) => `${e.quantity} ${e.type}`).join(', ')} at delivery`, body: `Return ${number} opened for ${o.number}`, href: `/staff/customer-returns/${r.id}`, refType: 'return', refId: r.id });
    }

    // Invoicing for company orders on terms
    if (o.paymentMethod === 'terms' && o.companyId) {
      const [c] = await tx.select().from(companies).where(eq(companies.id, o.companyId));
      if (c.invoicePer === 'docket') await invoiceOrder(tx, o, actor.staffId, [d.id]);
      else {
        const open = await tx.select({ id: deliveryDockets.id }).from(deliveryDockets).where(and(eq(deliveryDockets.orderId, o.id), inArray(deliveryDockets.status, ['draft', 'dispatched'])));
        const left = await tx.select({ n: sql<number>`sum(${orderLines.quantity} - ${orderLines.fulfilled} - ${orderLines.returned})`.mapWith(Number) }).from(orderLines).where(eq(orderLines.orderId, o.id));
        if (!open.length && (left[0]?.n ?? 0) <= 0) {
          const all = await tx.select({ id: deliveryDockets.id }).from(deliveryDockets).where(and(eq(deliveryDockets.orderId, o.id), inArray(deliveryDockets.status, ['delivered', 'delivered_with_exceptions'])));
          await invoiceOrder(tx, o, actor.staffId, all.map((x) => x.id));
        }
      }
    }
    // The order completes once everything is out, delivered, and paid (or invoiced)
    const left = await tx.select({ n: sql<number>`sum(${orderLines.quantity} - ${orderLines.fulfilled} - ${orderLines.returned})`.mapWith(Number) }).from(orderLines).where(eq(orderLines.orderId, o.id));
    const pending = await tx.select({ id: deliveryDockets.id }).from(deliveryDockets).where(and(eq(deliveryDockets.orderId, o.id), inArray(deliveryDockets.status, ['draft', 'dispatched'])));
    if ((left[0]?.n ?? 0) <= 0 && !pending.length && (o.paymentMethod === 'terms' || o.paidCents >= o.totalCents)) {
      await tx.update(orders).set({ status: 'completed', completedAt: new Date(), fulfilmentStatus: 'fulfilled' }).where(eq(orders.id, o.id));
    }
    if (o.customerEmail) await enqueue(tx, actor.organisationId, 'email.send', { to: o.customerEmail, template: 'docket_delivered', params: { number: o.number, docket: d.number, receivedBy: input.receivedByName.trim() } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'docket.deliver', actorStaffId: actor.staffId, entityType: 'docket', entityId: d.id, after: { status, receivedBy: input.receivedByName.trim(), exceptions: ex, clientId: input.clientId } });
    return { docket: upd, duplicate: false, returnId };
  }, actor.organisationId);
}

/** A draft docket can be cancelled; once dispatched it is delivered or returned. */
export async function cancelDocket(actor: Actor, docketId: number) {
  requirePermission(actor, 'order.pick_pack_dispatch');
  return withOrg(async (tx) => {
    const [d] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, docketId)).for('update');
    if (!d || d.status !== 'draft') return fail('Only a draft docket can be cancelled.');
    await tx.update(deliveryDockets).set({ status: 'cancelled' }).where(eq(deliveryDockets.id, d.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'docket.cancel', actorStaffId: actor.staffId, entityType: 'docket', entityId: d.id });
  }, actor.organisationId);
}

/** The printable docket: lines, lots, and prices only when the company wants them. */
export async function docketForPrint(tx: Tx, docketId: number) {
  const [d] = await tx.select().from(deliveryDockets).where(eq(deliveryDockets.id, docketId));
  if (!d) return null;
  const [o] = await tx.select().from(orders).where(eq(orders.id, d.orderId));
  const [c] = d.companyId ? await tx.select().from(companies).where(eq(companies.id, d.companyId)) : [];
  const lines = await tx.select({ dl: docketLines, l: orderLines }).from(docketLines).innerJoin(orderLines, eq(orderLines.id, docketLines.orderLineId)).where(eq(docketLines.docketId, d.id)).orderBy(asc(orderLines.position));
  const lotIds = [...new Set(lines.flatMap((x) => x.dl.lots.map((u) => u.lotId)))];
  const codes = new Map((lotIds.length ? await tx.select({ id: lots.id, code: lots.code }).from(lots).where(inArray(lots.id, lotIds)) : []).map((r) => [r.id, r.code]));
  return { docket: d, order: o, company: c ?? null, showPrices: !!c?.showPricesOnDockets, lines: lines.map((x) => ({ ...x, lotCodes: x.dl.lots.map((u) => codes.get(u.lotId)).filter(Boolean) as string[] })) };
}
