'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { orders } from '@/modules/sales/schema';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError, REASONS, requestApproval } from '@/modules/approvals/service';
import { cancelOrder, changeDeposit, handOver, markReady, markSpecialOrder, OrderError, staffDecision, type HandoverPayment } from '@/modules/orders/checkout';
import { createDocket, FulfilmentError } from '@/modules/orders/fulfilment';
import { MONEY_INPUT_ERROR, moneyCents } from '@/lib/money-input';
import { releaseUnpaid, UnpaidReleaseError } from '@/modules/orders/unpaid';

// Server actions for portal, staff-placed and exchange orders. Every one re-checks the permission in the
// module it calls; errors come back as ?error= on the order page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;
const order = (id: number) => `/admin/orders/${id}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof OrderError || e instanceof FulfilmentError || e instanceof ApprovalError || e instanceof UnpaidReleaseError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function staffDecisionAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  const raw = str(f, 'decision');
  if (raw !== 'approve' && raw !== 'reject') redirect(`${order(id)}?error=${encodeURIComponent('Choose Approve order or Decline. Nothing was changed.')}`);
  const d = raw;
  await run(order(id), d === 'approve' ? 'Approved: the stock is set aside and the customer is told.' : 'Declined: the order is cancelled and the customer is told.', () => staffDecision(actor, id, d, str(f, 'note') || undefined));
}

export async function staffApproveOrderAction(f: FormData) {
  f.set('decision', 'approve');
  return staffDecisionAction(f);
}

export async function staffDeclineOrderAction(f: FormData) {
  f.set('decision', 'reject');
  return staffDecisionAction(f);
}

export async function changeDepositAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  // Only spaces said "Deposit waived."; blank is refused, 0 waives (QA loop 2026-12-03, B4-18)
  const amount = str(f, 'deposit') === '' ? NaN : cents(f, 'deposit');
  await run(order(id), amount ? `Deposit changed to $${(amount / 100).toFixed(2)}.` : 'Deposit waived.', () => {
    if (Number.isNaN(amount)) throw new OrderError(str(f, 'deposit') === '' ? 'Enter the deposit like 12.50. Enter 0 to waive it.' : MONEY_INPUT_ERROR); // (QA loop 2026-12-03, SO3-1, B4-18)
    return changeDeposit(actor, id, amount, int(f, 'approvalId') || null);
  });
}

export async function requestDepositApprovalAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  const amount = cents(f, 'deposit');
  const reason = str(f, 'reason');
  await run(order(id), (r) => `Request ${(r as { number: string }).number} sent to the Managers. Change the deposit once it is approved.`, () => {
    if (!Number.isInteger(amount) || amount < 0) throw new OrderError('Enter the new deposit, for example 25.00 or 0.');
    if (!REASONS.deposit_change.includes(reason)) throw new OrderError('Choose a reason from the list.');
    return withOrg(async (tx) => {
      // A deposit above the order total can't be used, so it isn't sent to the Managers (29 Nov round 2, R2-L2)
      const [o] = await tx.select({ number: orders.number, status: orders.status, totalCents: orders.totalCents, depositDueCents: orders.depositDueCents }).from(orders).where(eq(orders.id, id));
      if (!o || o.status !== 'open') throw new OrderError('Only an open order’s deposit can change.');
      if (amount > o.totalCents) throw new OrderError('The deposit can’t be more than the order.');
      if (amount === o.depositDueCents) throw new OrderError('That is already the deposit.');
      return requestApproval(tx, actor, { type: 'deposit_change', refType: 'order', refId: String(id), amountCents: amount, details: { orderId: id, number: o.number, depositCents: amount, oldDepositCents: o.depositDueCents, totalCents: o.totalCents }, reason, note: str(f, 'note') });
    }, actor.organisationId);
  });
}

export async function markReadyAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  await run(order(id), 'Ready to collect: the customer gets the pickup code by email.', () => markReady(actor, id));
}

export async function handOverAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  const amount = str(f, 'amount') ? cents(f, 'amount') : 0;
  const method = str(f, 'method') as HandoverPayment['method'];
  const payment: HandoverPayment | null = amount
    ? { method: (['cash', 'bank_transfer', 'wallet', 'store_credit'] as const).includes(method) ? method : 'cash', amountCents: amount, reference: str(f, 'reference') || undefined, cashSessionId: int(f, 'cashSessionId') || null }
    : null;
  await run(order(id), 'Handed over: the order is complete.', () => {
    if (Number.isNaN(amount) || amount < 0) throw new OrderError('Enter the amount taken, for example 25.00.');
    return handOver(actor, id, { code: str(f, 'code'), payment });
  });
}

export async function specialOrderAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  await run(order(id), (r) => `Added to purchase order ${(r as { number: string }).number}.`, () => markSpecialOrder(actor, int(f, 'orderLineId')));
}

export async function createDocketAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  const lines = f.getAll('lineId').map(Number).map((lid) => ({ orderLineId: lid, quantity: int(f, `qty_${lid}`) })).filter((l) => l.quantity > 0);
  await run(order(id), (r) => `Docket ${(r as { number: string }).number} drafted. Dispatch it when it leaves.`, () => createDocket(actor, { orderId: id, lines, packages: int(f, 'packages') || 1, deliveryAddress: str(f, 'address') || null, idempotencyKey: str(f, 'key') || undefined }), (r) => `/admin/dockets/${(r as { id: number }).id}`);
}

export async function cancelOrderAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  await run(order(id), 'Order cancelled. Any stock set aside for it is available again.', () => {
    const reason = str(f, 'reason');
    if (!reason) throw new OrderError('Say why the order is cancelled.');
    return cancelOrder({ staff: actor }, id, reason);
  });
}

// (Han, 3 Dec 2026: unpaid orders don't leave) A Manager or Owner lets an unpaid order go out, with a reason.
// Back to the order or docket page it was released from.
export async function releaseUnpaidAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'orderId');
  const raw = str(f, 'back');
  const path = /^\/admin\/(orders|dockets)\/\d+$/.test(raw) ? raw : order(id);
  await run(path, 'Released: it can go out unpaid. The reason is in the audit log and on the order’s note.', () => releaseUnpaid(actor, id, str(f, 'reason')));
}
