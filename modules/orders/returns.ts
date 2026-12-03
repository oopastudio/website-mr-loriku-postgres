// Returns and exchanges (spec section 12 "Returns"). A return names its reason per line; Cashier and Sales
// Staff need approval (return.create). Each returned unit is restocked, put in damaged, or recorded as
// missing; faulty units keep their lot so a supplier claim can follow. The refund goes back to the original
// tender, to store credit, or into an exchange. Returns are accepted within the set window; customised
// items only when faulty.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { writeAudit } from '@/lib/audit';
import { withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { decide, requirePermission, type Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { consumeApproval, notify, staffWithRoles } from '@/modules/approvals/service';
import { creditNotes } from '@/modules/customers/schema';
import { applyMovement, newLotCode } from '@/modules/inventory/service';
import { lots } from '@/modules/inventory/schema';
import { diliDay } from '@/modules/platform/fx';
import type { CustomerSession } from '@/modules/portal/auth';
import { customerAccounts } from '@/modules/portal/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { cashSessions, orderLines, orders, payments } from '@/modules/sales/schema';
import { takeLots } from './checkout';
import { GUEST, priceLines } from './pricing';
import { returnLines, returns, storeCreditEntries } from './schema';

export class ReturnError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new ReturnError(m); };
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

export const RETURN_REASONS = { change_of_mind: 'Changed mind', wrong_size: 'Wrong size', wrong_item: 'Wrong item', faulty: 'Faulty', warranty: 'Warranty' } as const;
export type ReturnReason = keyof typeof RETURN_REASONS;
export const DISPOSITIONS = { restocked: 'Back to stock', damaged: 'Damaged', missing: 'Missing' } as const;

export type ReturnInput = { orderId: number; lines: { orderLineId: number; quantity: number; reason: ReturnReason }[]; refundTo: 'original' | 'store_credit' | 'exchange'; note?: string; approvalId?: number | null };

/** Units of a line that can still be returned: handed over, less returned and on open returns. Nothing on a
 *  voided (cancelled) sale: its money and stock went back with the void. */
export async function returnable(tx: Tx, orderId: number) {
  const [o] = await tx.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, orderId));
  if (o?.status === 'cancelled') return lines.map((l) => ({ line: l, left: 0 }));
  const pending = await tx.select({ id: returnLines.orderLineId, q: sql<number>`sum(${returnLines.quantity})`.mapWith(Number) }).from(returnLines).innerJoin(returns, eq(returns.id, returnLines.returnId))
    .where(and(eq(returns.orderId, orderId), inArray(returns.status, ['requested', 'open']))).groupBy(returnLines.orderLineId);
  return lines.map((l) => ({ line: l, left: l.fulfilled - l.returned - (pending.find((p) => p.id === l.id)?.q ?? 0) }));
}

/** The most a return on this sale can refund now: the value of the units still returnable. An approval
 *  for a return can't ask for more (QA loop 2026-12-03, L1 T-20). */
export async function returnableCents(tx: Tx, orderId: number) {
  return (await returnable(tx, orderId)).reduce((n, x) => n + (x.left > 0 && x.line.quantity > 0 ? Math.round((x.line.totalCents * x.left) / x.line.quantity) : 0), 0);
}

/** The value of the cheapest single unit that can still come back: an approval for less covers nothing
 *  (QA loop 2026-12-03, O2-3). Null when nothing can be returned. */
export async function cheapestReturnableCents(tx: Tx, orderId: number) {
  const units = (await returnable(tx, orderId)).filter((x) => x.left > 0 && x.line.quantity > 0).map((x) => Math.round(x.line.totalCents / x.line.quantity));
  return units.length ? Math.min(...units) : null;
}

/** The line reason that matches an approval's reason, so what the Manager approved carries to the return (QA loop 2026-12-03, L1 T-20). */
export const reasonFromApproval = (r?: string | null): ReturnReason | undefined => (Object.entries(RETURN_REASONS).find(([, v]) => v === r)?.[0] as ReturnReason | undefined);

/** Opens a return: staff at the counter or in the back office (open), or the customer in the portal (requested). */
export async function createReturn(who: { staff: Actor; source: 'till' | 'back_office' } | { customer: CustomerSession }, input: ReturnInput) {
  // 1.5 was taken as 2 (QA loop 2026-12-03, S2-3): quantities are whole units
  if (input.lines.some((l) => !Number.isInteger(l.quantity))) fail('Enter whole numbers for the quantities coming back.');
  const want = input.lines.filter((l) => l.quantity > 0);
  if (!want.length) fail('Choose what is coming back.');
  if (want.some((l) => !(l.reason in RETURN_REASONS))) fail('Give a reason for each item.');
  if (!['original', 'store_credit', 'exchange'].includes(input.refundTo)) fail('Choose how to refund.');
  const staff = 'staff' in who ? who.staff : null;
  const d = staff ? decide(staff, 'return.create') : null;
  if (d?.outcome === 'deny') requirePermission(staff!, 'return.create');
  const orgId = staff?.organisationId ?? ('customer' in who ? who.customer.account.organisationId : 0);
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, input.orderId)).for('update');
    if (!o || ('customer' in who && o.accountId !== who.customer.account.id)) return fail('Order not found.');
    if (o.status === 'cancelled') fail(`${o.number} was voided: its payment and stock have already gone back.`);
    if ((input.refundTo === 'store_credit') && !o.accountId) fail('Store credit needs a customer account. Refund to the original payment instead.');
    const days = await settingNumber(tx, 'return_window_days', 14);
    const since = o.completedAt ?? o.createdAt;
    const late = Date.now() - since.getTime() > days * 86_400_000;
    const avail = await returnable(tx, o.id);
    for (const w of want) {
      const a = avail.find((x) => x.line.id === w.orderLineId) ?? fail('That item isn’t on this order.');
      if (w.quantity > a.left) fail(`${a.line.title}: only ${a.left} can be returned.`);
      const defect = w.reason === 'faulty' || w.reason === 'warranty';
      if ((a.line.names?.length || a.line.jobId) && !defect) fail(`${a.line.title} was personalised, so it can be returned only if it is faulty.`);
      if (late && !defect) fail(`Returns are accepted within ${days} days. This order was ${o.completedAt ? 'completed' : 'placed'} on ${diliDay(since)}.`);
    }
    if (d?.outcome === 'approval') {
      if (!input.approvalId) fail('Your role needs a Manager’s approval for a return. Ask for one first.');
    }
    const refundOf = (lineId: number, q: number) => { const l = avail.find((x) => x.line.id === lineId)!.line; return Math.round((l.totalCents * q) / l.quantity); };
    const total = want.reduce((n, w) => n + refundOf(w.orderLineId, w.quantity), 0);
    // The approval covers up to the amount the Manager saw. Too little says by how much and what to do, not just
    // "Only $100.00 was approved." (QA loop 2026-12-03, O2-3)
    if (d?.outcome === 'approval') {
      const [a] = await tx.select({ approved: approvalRequests.approvedAmountCents, type: approvalRequests.type, refId: approvalRequests.refId }).from(approvalRequests).where(eq(approvalRequests.id, input.approvalId!));
      if (a && a.type === 'return' && a.refId === String(o.id) && a.approved != null && total > a.approved) fail(`This return needs ${dollars(total)} but only ${dollars(a.approved)} was approved. Ask again for the full amount.`);
    }
    if (d?.outcome === 'approval') await consumeApproval(tx, orgId, input.approvalId!, { type: 'return', refType: 'order', refId: String(o.id), amountCents: total, staffId: staff!.staffId });
    const { number } = await allocate(tx, orgId, 'return');
    const [{ id: returnId }] = await tx.insert(returns).values({
      organisationId: orgId, number, orderId: o.id, locationId: o.locationId, status: staff ? 'open' : 'requested', source: staff ? ('source' in who ? who.source : 'back_office') : 'portal',
      refundTo: input.refundTo, refundCents: total, approvalId: input.approvalId ?? null, note: input.note?.trim() || null, requestedBy: staff?.staffId ?? null, accountId: o.accountId,
    }).$returningId();
    const [r] = await tx.select().from(returns).where(eq(returns.id, returnId));
    await tx.insert(returnLines).values(want.map((w) => {
      const l = avail.find((x) => x.line.id === w.orderLineId)!.line;
      return { organisationId: orgId, returnId: r.id, orderLineId: w.orderLineId, quantity: w.quantity, reason: w.reason, lotId: l.lots?.[0]?.lotId ?? null, refundCents: refundOf(w.orderLineId, w.quantity) };
    }));
    if (!staff) await notify(tx, orgId, await staffWithRoles(tx, ['manager', 'sales_staff'], o.locationId), { type: 'return.requested', title: `Return request ${number} for ${o.number}`, href: `/admin/customer-returns/${r.id}`, refType: 'return', refId: r.id });
    await writeAudit(tx, { organisationId: orgId, action: 'return.create', actorStaffId: staff?.staffId ?? null, entityType: 'return', entityId: r.id, after: { number, order: o.number, lines: want, refundTo: input.refundTo, total } });
    return r;
  }, orgId);
}

/** Staff accept a portal request (it becomes open: bring the items in) or decline it. */
export async function reviewReturn(actor: Actor, returnId: number, decision: 'accept' | 'decline', note?: string) {
  requirePermission(actor, 'order.manage');
  return withOrg(async (tx) => {
    const [r] = await tx.select().from(returns).where(eq(returns.id, returnId)).for('update');
    if (!r || r.status !== 'requested') return fail('Only a requested return can be reviewed.');
    await tx.update(returns).set({ status: decision === 'accept' ? 'open' : 'declined', decidedBy: actor.staffId, note: note ? `${r.note ? `${r.note}\n` : ''}${note}` : r.note, closedAt: decision === 'decline' ? new Date() : null }).where(eq(returns.id, r.id));
    const [o] = await tx.select({ email: orders.customerEmail, number: orders.number }).from(orders).where(eq(orders.id, r.orderId));
    if (o.email) await enqueue(tx, actor.organisationId, 'email.send', { to: o.email, template: decision === 'accept' ? 'return_accepted' : 'return_declined', params: { number: r.number, order: o.number, note: note ?? '' } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: `return.${decision}`, actorStaffId: actor.staffId, entityType: 'return', entityId: r.id, after: { note } });
  }, actor.organisationId);
}

/** Who can finish a return: anyone who manages orders, or who takes returns at the counter (the approval, when
 *  their role needs one, was used when the return was opened). Portal requests are reviewed by order.manage. */
export const canCompleteReturn = (actor: Actor) => decide(actor, 'order.manage').outcome === 'allow' || decide(actor, 'return.create').outcome !== 'deny';
function requireCompleter(actor: Actor) {
  if (!canCompleteReturn(actor)) requirePermission(actor, 'order.manage');
}

/** The open cash session a cash refund comes out of: the one given, or the only open one at the location. */
async function refundSession(tx: Tx, locationId: number, given?: number | null) {
  const open = await tx.select({ id: cashSessions.id }).from(cashSessions).where(and(eq(cashSessions.locationId, locationId), eq(cashSessions.status, 'open'), eq(cashSessions.training, false)));
  if (given) return open.some((s) => s.id === given) ? given : fail('That cash session isn’t open at this shop.');
  if (open.length === 1) return open[0].id;
  return fail(open.length ? 'More than one till is open here: choose the cash session the money comes from.' : 'Open a cash session at this shop first: the cash refund comes out of the drawer.');
}

export type CompleteInput = {
  dispositions: { returnLineId: number; disposition: keyof typeof DISPOSITIONS }[];
  exchange?: { variantId: number; quantity: number }[]; // the replacement items, for refundTo = exchange
  exchangePayment?: { method: 'cash' | 'bank_transfer' | 'wallet'; amountCents: number; cashSessionId?: number | null } | null; // when the replacement costs more
  cashSessionId?: number | null; // the drawer for cash refunds and cash top-ups, when several are open
};

/** The goods are in: each unit is restocked, damaged or missing, and the money goes back. */
export async function completeReturn(actor: Actor, returnId: number, input: CompleteInput) {
  requireCompleter(actor);
  return withOrg(async (tx) => {
    const [r] = await tx.select().from(returns).where(eq(returns.id, returnId)).for('update');
    if (!r || r.status !== 'open') return fail('Only an open return can be completed.');
    const [o] = await tx.select().from(orders).where(eq(orders.id, r.orderId)).for('update');
    const rls = await tx.select().from(returnLines).where(eq(returnLines.returnId, r.id));
    const moves: Parameters<typeof applyMovement>[2] = [], damaged: Parameters<typeof applyMovement>[2] = [];
    for (const rl of rls) {
      const disp = input.dispositions.find((x) => x.returnLineId === rl.id)?.disposition ?? fail('Say what happens to each item: back to stock, damaged or missing.');
      if (!(disp in DISPOSITIONS)) fail('Choose back to stock, damaged or missing.');
      const [ol] = await tx.select().from(orderLines).where(eq(orderLines.id, rl.orderLineId)).for('update');
      if (ol.returned + rl.quantity > ol.quantity) fail(`${ol.title}: only ${Math.max(0, ol.quantity - ol.returned)} of ${ol.quantity} can still come back.`);
      if (ol.stockItemId && disp !== 'missing') {
        let lotId = rl.lotId;
        if (!lotId) {
          const code = await newLotCode(tx, actor.organisationId);
          [{ id: lotId }] = await tx.insert(lots).values({ organisationId: actor.organisationId, stockItemId: ol.stockItemId, code, note: `Returned on ${r.number}` }).$returningId();
        }
        (disp === 'restocked' ? moves : damaged).push({ stockItemId: ol.stockItemId, locationId: r.locationId, lotId, deltas: disp === 'restocked' ? { available: rl.quantity } : { damaged: rl.quantity } });
      }
      await tx.update(returnLines).set({ disposition: disp }).where(eq(returnLines.id, rl.id));
      await tx.update(orderLines).set({ returned: ol.returned + rl.quantity }).where(eq(orderLines.id, ol.id));
    }
    if (moves.length) await applyMovement(tx, { organisationId: actor.organisationId, reason: 'restock', staffId: actor.staffId, refType: 'return', refId: r.number }, moves);
    if (damaged.length) await applyMovement(tx, { organisationId: actor.organisationId, reason: 'return_damaged', staffId: actor.staffId, refType: 'return', refId: r.number }, damaged);

    // The money
    const onTerms = o.paymentMethod === 'terms' && !!o.companyId;
    // Off account, a refund pays back only what was paid for these goods, worked out now rather than when the
    // return opened: a customer who paid after a refused delivery gets that money back. What was paid beyond the
    // value of the goods kept is what can come back (29 Nov test, H6 and R2-M1).
    let refund = r.refundCents, exchangeOrderId: number | null = null, refundMethod: string | null = null;
    if (!onTerms) {
      const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
      const valueOf = (l: typeof lines[number], q: number) => Math.round((l.totalCents * q) / l.quantity);
      const goods = rls.reduce((n, rl) => n + valueOf(lines.find((l) => l.id === rl.orderLineId)!, rl.quantity), 0);
      const kept = Math.max(0, o.totalCents - lines.reduce((n, l) => n + valueOf(l, l.returned) + Math.round((l.taxCents * l.returned) / l.quantity), 0));
      refund = Math.max(0, Math.min(goods, o.paidCents - kept));
    }
    const refundPaid = refund;
    if (r.refundTo === 'exchange') {
      const pay = input.exchangePayment?.method === 'cash' ? { ...input.exchangePayment, cashSessionId: await refundSession(tx, r.locationId, input.exchangePayment.cashSessionId ?? input.cashSessionId) } : input.exchangePayment ?? null;
      const ex = await exchangeOrder(tx, actor, o, r.number, input.exchange ?? [], refund, pay);
      exchangeOrderId = ex.orderId;
      refund = ex.leftOver; // what the replacement didn't use goes back to the original tender
    }
    if (refund > 0 && (r.refundTo === 'store_credit')) {
      await tx.insert(storeCreditEntries).values({ organisationId: actor.organisationId, accountId: o.accountId!, amountCents: refund, reason: 'return', refType: 'return', refId: r.number, staffId: actor.staffId });
      await tx.update(customerAccounts).set({ storeCreditCents: sql`${customerAccounts.storeCreditCents} + ${refund}` }).where(eq(customerAccounts.id, o.accountId!));
    } else if (refund > 0 && o.paymentMethod === 'terms' && o.companyId) {
      // On account: a credit note against the company's balance
      const { number } = await allocate(tx, actor.organisationId, 'credit_note');
      await tx.insert(creditNotes).values({ organisationId: actor.organisationId, number, companyId: o.companyId, issuedOn: diliDay(), amountCents: refund, reason: `Return ${r.number} on ${o.number}`, createdBy: actor.staffId });
    } else if (refund > 0) {
      const [orig] = await tx.select().from(payments).where(and(eq(payments.orderId, o.id), eq(payments.status, 'captured'), sql`${payments.amountCents} > 0`)).orderBy(asc(payments.id)).limit(1);
      const method = orig?.method ?? 'cash';
      const cashSessionId = method === 'cash' ? await refundSession(tx, r.locationId, input.cashSessionId) : null;
      await tx.insert(payments).values({ organisationId: actor.organisationId, orderId: o.id, method, tender: orig?.tender ?? null, kind: 'refund', amountCents: -refund, reference: r.number, status: 'captured', cashSessionId, staffId: actor.staffId, createdAt: new Date() });
      const paid = o.paidCents - refund;
      await tx.update(orders).set({ paidCents: paid, paymentStatus: paid <= 0 ? 'refunded' : 'partially_refunded' }).where(eq(orders.id, o.id));
      refundMethod = method;
      // A bank transfer refund isn't money out of a drawer: someone has to send it. The Owner and Accountant are
      // told, as for a paid order that is cancelled (QA loop 2026-12-03, W5-5)
      if (method === 'bank_transfer') await notify(tx, actor.organisationId, await staffWithRoles(tx, ['owner', 'accountant']), { type: 'return.refund_due', title: `${r.number}: send ${dollars(refund)} back to ${o.customerName ?? 'the customer'} by bank transfer`, body: `Order ${o.number}. Put ${r.number} in the transfer reference.`, href: `/admin/customer-returns/${r.id}`, refType: 'return', refId: r.id });
    }
    // A bank transfer still awaited follows what is owed after the return, so the order page and the bank match
    // ask for $59.70, not the original $79.60 (QA loop 2026-12-03, O2-4). Worked out as the order page does.
    if (!onTerms) {
      const after = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
      const back = after.reduce((n, l) => n + (l.returned ? Math.round(((l.totalCents + l.taxCents) * l.returned) / l.quantity) : 0), 0);
      const [now] = await tx.select({ paid: orders.paidCents }).from(orders).where(eq(orders.id, o.id));
      let left = Math.max(0, o.totalCents - back - now.paid);
      const waiting = await tx.select().from(payments).where(and(eq(payments.orderId, o.id), eq(payments.status, 'awaiting'), eq(payments.method, 'bank_transfer'))).orderBy(asc(payments.id));
      for (const p of waiting) {
        const amount = Math.min(p.amountCents, left);
        left -= amount;
        if (amount !== p.amountCents) await tx.update(payments).set(amount > 0 ? { amountCents: amount } : { status: 'refunded' }).where(eq(payments.id, p.id));
      }
    }
    // The return keeps what it actually paid back (or put into the exchange), which the journal posts (29 Nov test, R2-M1)
    await tx.update(returns).set({ status: 'closed', closedAt: new Date(), decidedBy: actor.staffId, exchangeOrderId, refundCents: refundPaid }).where(eq(returns.id, r.id));
    if (o.customerEmail && (refund > 0 || exchangeOrderId)) await enqueue(tx, actor.organisationId, 'email.send', { to: o.customerEmail, template: 'return_completed', params: { number: r.number, refund: (refund / 100).toFixed(2), to: r.refundTo } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'return.complete', actorStaffId: actor.staffId, entityType: 'return', entityId: r.id, after: { dispositions: input.dispositions, refund, exchangeOrderId } });
    return { refund, exchangeOrderId, refundMethod, number: r.number };
  }, actor.organisationId);
}

/** The replacement items in an exchange: a new order paid by the return, plus anything extra the customer pays now. */
async function exchangeOrder(tx: Tx, actor: Actor, from: typeof orders.$inferSelect, returnNumber: string, items: { variantId: number; quantity: number }[], credit: number, extra: CompleteInput['exchangePayment']) {
  const wanted = items.filter((i) => i.quantity > 0);
  if (!wanted.length) fail('Choose the replacement items.');
  const priced = await priceLines(tx, GUEST, wanted);
  const total = priced.reduce((n, p) => n + p.quantity * p.unitPriceCents, 0);
  const owed = Math.max(0, total - credit);
  if (owed > 0 && (extra?.amountCents ?? 0) !== owed) fail(`The replacement costs $${(owed / 100).toFixed(2)} more. Take that payment to finish the exchange.`);
  const { number } = await allocate(tx, actor.organisationId, 'order');
  const [{ id: orderId }] = await tx.insert(orders).values({
    organisationId: actor.organisationId, clientId: randomUUID(), number, channel: 'exchange', locationId: from.locationId, staffId: actor.staffId, customerName: from.customerName, customerPhone: from.customerPhone, accountId: from.accountId, companyId: from.companyId,
    fulfilment: 'counter', subtotalCents: total, totalCents: total, paidCents: total, paymentStatus: 'paid', fulfilmentStatus: 'fulfilled', status: 'completed', completedAt: new Date(), note: `Exchange for ${returnNumber}`, createdAt: new Date(),
  }).$returningId();
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const moves: Parameters<typeof applyMovement>[2] = [];
  for (const [i, p] of priced.entries()) {
    let used: { lotId: number; quantity: number }[] = [];
    if (p.tracked && p.stockItemId) {
      used = await takeLots(tx, p.stockItemId, from.locationId, p.quantity);
      if (used.reduce((n, u) => n + u.quantity, 0) < p.quantity) fail(`${p.title}: not enough in stock for the exchange.`);
      for (const u of used) moves.push({ stockItemId: p.stockItemId, locationId: from.locationId, lotId: u.lotId, deltas: { available: -u.quantity } });
    }
    await tx.insert(orderLines).values({ organisationId: actor.organisationId, orderId: o.id, position: i + 1, variantId: p.variantId, stockItemId: p.tracked ? p.stockItemId : null, title: p.title, sku: p.sku, quantity: p.quantity, unitPriceCents: p.unitPriceCents, listPriceCents: p.listPriceCents, totalCents: p.quantity * p.unitPriceCents, costCents: p.avgCostCents, lots: used, fulfilled: p.quantity });
  }
  if (moves.length) await applyMovement(tx, { organisationId: actor.organisationId, reason: 'sale', staffId: actor.staffId, refType: 'order', refId: number }, moves);
  const used = Math.min(credit, total);
  if (used) await tx.insert(payments).values({ organisationId: actor.organisationId, orderId: o.id, method: 'exchange', amountCents: used, reference: returnNumber, status: 'captured', staffId: actor.staffId, createdAt: new Date() });
  if (owed) await tx.insert(payments).values({ organisationId: actor.organisationId, orderId: o.id, method: extra!.method, amountCents: owed, status: 'captured', cashSessionId: extra!.cashSessionId ?? null, staffId: actor.staffId, createdAt: new Date() });
  return { orderId: o.id, leftOver: credit - used };
}

/** Store credit spent on an order (the portal applies it at checkout; the till as a tender). */
export async function spendStoreCredit(tx: Tx, organisationId: number, accountId: number, cents: number, ref: { type: string; id: string }, staffId: number | null) {
  const [a] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, accountId)).for('update');
  if (!a || a.storeCreditCents < cents) fail('Not enough store credit.');
  await tx.insert(storeCreditEntries).values({ organisationId, accountId, amountCents: -cents, reason: 'spent', refType: ref.type, refId: ref.id, staffId });
  await tx.update(customerAccounts).set({ storeCreditCents: a.storeCreditCents - cents }).where(eq(customerAccounts.id, accountId));
}
