// (Han, 3 Dec 2026: unpaid orders don't leave)
// An order that isn't fully paid can't go out: no docket is created, dispatched or signed for it, and a
// pickup isn't handed over. The deposit only lets the work start; the goods leave when everything is paid.
// Business accounts on payment terms are invoiced later, so they go through. A Manager or Owner can still
// release an unpaid order, with a reason: that goes in the audit log and on the order's note, and covers
// every later step for up to the amount that was owed when it was released.

import { and, eq } from 'drizzle-orm';
import { auditEvents } from '@/lib/audit/schema';
import { writeAudit } from '@/lib/audit';
import { withOrg, type Tx } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { orderLines, orders, type Order } from '@/modules/sales/schema';

export type UnpaidStep = 'docket' | 'dispatch' | 'sign' | 'handover';

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** On account: a business account on payment terms, invoiced later. */
export const onTerms = (o: Pick<Order, 'paymentMethod' | 'companyId'>) => o.paymentMethod === 'terms' && !!o.companyId;

/** What is still owed, as the order page shows it: the total, less goods that came back, less what was paid. */
export function owedOn(o: Pick<Order, 'paymentMethod' | 'companyId' | 'totalCents' | 'paidCents'>, lines: { totalCents: number; taxCents: number; quantity: number; returned: number }[]) {
  if (onTerms(o)) return 0;
  const returnedValue = lines.reduce((n, l) => n + (l.returned ? Math.round(((l.totalCents + l.taxCents) * l.returned) / l.quantity) : 0), 0);
  return Math.max(0, o.totalCents - returnedValue - o.paidCents);
}

export async function owedCents(tx: Tx, o: Order) {
  if (onTerms(o)) return 0;
  const lines = await tx.select({ totalCents: orderLines.totalCents, taxCents: orderLines.taxCents, quantity: orderLines.quantity, returned: orderLines.returned }).from(orderLines).where(eq(orderLines.orderId, o.id));
  return owedOn(o, lines);
}

/** The largest amount a Manager or Owner released this order for, or 0. */
export async function releasedCents(tx: Tx, o: Pick<Order, 'id' | 'organisationId'>) {
  const rows = await tx.select({ after: auditEvents.after }).from(auditEvents)
    .where(and(eq(auditEvents.organisationId, o.organisationId), eq(auditEvents.action, 'order.release_unpaid'), eq(auditEvents.entityType, 'order'), eq(auditEvents.entityId, String(o.id))));
  return rows.reduce((m, r) => Math.max(m, Number((r.after as { owedCents?: number } | null)?.owedCents ?? 0)), 0);
}

const NEXT: Record<UnpaidStep, string> = {
  docket: 'Wait for payment, or ask a Manager to release it.',
  dispatch: 'Wait for payment, or ask a Manager to release it.',
  sign: 'Don’t leave the goods. Call the shop: a Manager can release it.',
  handover: 'Take payment before handing over, or ask a Manager to release it.',
};

/** The message staff see when an unpaid order can't go out at this step. */
export const unpaidMessage = (owed: number, step: UnpaidStep) => `Unpaid: ${usd(owed)} still owed. ${NEXT[step]}`;

/**
 * Null when the order may go out at this step (paid, on terms, or released for at least what is owed),
 * else the message to refuse it with. `owed` can be passed when the caller already worked it out.
 */
export async function unpaidBlock(tx: Tx, o: Order, step: UnpaidStep, owed?: number): Promise<string | null> {
  const due = owed ?? await owedCents(tx, o);
  if (due <= 0) return null;
  if ((await releasedCents(tx, o)) >= due) return null;
  return unpaidMessage(due, step);
}

/** A Manager or Owner (for every location, or this order's). */
export const canReleaseUnpaid = (actor: Actor, locationId: number | null) =>
  actor.roles.some((r) => (r.role === 'manager' || r.role === 'owner') && (r.locationId == null || locationId == null || r.locationId === locationId));

export class UnpaidReleaseError extends Error {
  readonly status = 400;
}

/** A Manager or Owner lets an unpaid order go out anyway. Call inside the caller's transaction, order row locked. */
export async function releaseUnpaidIn(tx: Tx, actor: Actor, o: Order, reason: string) {
  if (!canReleaseUnpaid(actor, o.locationId)) throw new UnpaidReleaseError('Only a Manager or Owner can release an unpaid order.');
  const why = reason.trim();
  if (!why) throw new UnpaidReleaseError('Say why this unpaid order can go out.');
  if (o.status !== 'open') throw new UnpaidReleaseError('Only an open order can be released.');
  const owed = await owedCents(tx, o);
  if (owed <= 0) throw new UnpaidReleaseError('Nothing is owed on this order, so it doesn’t need releasing.');
  const line = `Released unpaid with ${usd(owed)} owed by ${actor.name}: ${why.slice(0, 300)}`;
  await tx.update(orders).set({ note: `${o.note ? `${o.note}\n` : ''}${line}` }).where(eq(orders.id, o.id));
  await writeAudit(tx, { organisationId: o.organisationId, action: 'order.release_unpaid', actorStaffId: actor.staffId, locationId: o.locationId, entityType: 'order', entityId: o.id, after: { number: o.number, owedCents: owed, reason: why } });
  return { owedCents: owed };
}

/** The order page's "Release unpaid order": the release covers the docket, dispatch, signing and pickup that follow. */
export async function releaseUnpaid(actor: Actor, orderId: number, reason: string) {
  if (!canReleaseUnpaid(actor, null)) throw new UnpaidReleaseError('Only a Manager or Owner can release an unpaid order.');
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o) throw new UnpaidReleaseError('Order not found.');
    return releaseUnpaidIn(tx, actor, o, reason);
  }, actor.organisationId);
}
