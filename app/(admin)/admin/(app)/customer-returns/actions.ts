'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { idempotent } from '@/lib/idempotency';
import { and, eq } from 'drizzle-orm';
import { returns } from '@/modules/orders/schema';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError, requestApproval } from '@/modules/approvals/service';
import { InventoryError } from '@/modules/inventory/service';
import { OrderError } from '@/modules/orders/checkout';
import { PricingError } from '@/modules/orders/pricing';
import { cheapestReturnableCents, completeReturn, createReturn, DISPOSITIONS, ReturnError, returnableCents, reviewReturn, type CompleteInput, type ReturnInput, type ReturnReason } from '@/modules/orders/returns';
import { MONEY_INPUT_ERROR, moneyCents } from '@/lib/money-input';

// Server actions for customer returns. The module checks the permission (return.create, order.manage)
// and writes the audit rows; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof ReturnError || e instanceof ApprovalError || e instanceof PricingError || e instanceof InventoryError || e instanceof OrderError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

const ret = (id: number) => `/admin/customer-returns/${id}`;
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

export async function createReturnAction(f: FormData) {
  const { actor } = await requireStaff();
  const orderId = int(f, 'orderId');
  // 1.5 goes to the module's whole-number check instead of being rounded to 2 (QA loop 2026-12-03, SO3-16)
  const lines = f.getAll('lineId').map(Number).map((lid) => ({ orderLineId: lid, quantity: Number(str(f, `qty_${lid}`) || 0), reason: str(f, `reason_${lid}`) as ReturnReason })).filter((l) => l.quantity > 0 || Number.isNaN(l.quantity));
  const input: ReturnInput = { orderId, lines, refundTo: str(f, 'refundTo') as ReturnInput['refundTo'], note: str(f, 'note'), approvalId: str(f, 'approvalId') ? int(f, 'approvalId') : null };
  await run(`/admin/customer-returns/new?order=${orderId}`, (r) => `Return ${(r as { number: string }).number} opened. Check the items in, then complete it.`, async () => {
    try {
      return await createReturn({ staff: actor, source: 'back_office' }, input);
    } catch (e) {
      // A second click of "Open the return" finds the return the first click opened with this approval, instead
      // of "That approval was already used." (QA loop 2026-12-03, SO3-13)
      if (!(e instanceof ApprovalError) || !input.approvalId) throw e;
      const [made] = await withOrg((tx) => tx.select({ id: returns.id, number: returns.number }).from(returns).where(and(eq(returns.approvalId, input.approvalId!), eq(returns.orderId, orderId))).limit(1), actor.organisationId);
      if (!made) throw e;
      return made;
    }
  }, (r) => ret((r as { id: number }).id));
}

/** For roles that need a Manager's approval to take a return (Cashier, Sales Staff). */
export async function requestReturnApprovalAction(f: FormData) {
  const { actor } = await requireStaff();
  const orderId = int(f, 'orderId');
  await run(`/admin/customer-returns/new?order=${orderId}`, 'Approval requested. A Manager has been notified; come back here once it is approved.',
    () => withOrg(async (tx) => {
      // A $99 approval on a $19.90 sale is refused: the most is what can still come back (QA loop 2026-12-03, L1 T-20)
      const amount = cents(f, 'amount');
      const max = await returnableCents(tx, orderId);
      // Say what is wrong with the amount (QA loop 2026-12-03, B4-17)
      if (!Number.isFinite(amount)) throw new ReturnError('Enter the refund amount like 12.50.');
      if (amount <= 0) throw new ReturnError('The refund amount must be more than 0.');
      if (amount > max) throw new ReturnError(`The most this sale can refund is ${dollars(max)}. Ask for that much or less.`);
      // An amount below the cheapest item can't cover any return: refuse it now, not at the counter (QA loop 2026-12-03, O2-3)
      const min = await cheapestReturnableCents(tx, orderId);
      if (min != null && amount < min) throw new ReturnError(`The cheapest item that can come back is ${dollars(min)}. Ask for at least that much.`);
      const ask = () => requestApproval(tx, actor, { type: 'return', refType: 'order', refId: String(orderId), amountCents: amount, details: { order: str(f, 'orderNumber') }, reason: str(f, 'reason'), note: str(f, 'note'), locationId: int(f, 'locationId') || null });
      // The form's key makes a double-click ask once (QA loop 2026-12-03, SO3-2)
      const key = str(f, 'key');
      return key ? (await idempotent(tx, actor.organisationId, 'return.approval', key, { orderId, amount, reason: str(f, 'reason'), note: str(f, 'note') }, ask)).result : ask();
    }, actor.organisationId));
}

export async function acceptReturnAction(f: FormData) {
  f.set('decision', 'accept');
  return reviewReturnAction(f);
}

export async function declineReturnAction(f: FormData) {
  f.set('decision', 'decline');
  return reviewReturnAction(f);
}

export async function reviewReturnAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'returnId');
  const raw = str(f, 'decision');
  if (raw !== 'accept' && raw !== 'decline') redirect(`${ret(id)}?error=${encodeURIComponent('Choose Accept or Decline. Nothing was changed.')}`);
  const decision = raw;
  await run(ret(id), decision === 'accept' ? 'Accepted. The customer has been told to bring the items in.' : 'Declined. The customer has been told.', () => reviewReturn(actor, id, decision, str(f, 'note') || undefined));
}

export async function completeReturnAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'returnId');
  const dispositions = f.getAll('returnLineId').map(Number).map((lid) => ({ returnLineId: lid, disposition: str(f, `disp_${lid}`) as keyof typeof DISPOSITIONS }));
  const exchange = f.getAll('exVariant').map(Number).map((v) => ({ variantId: v, quantity: int(f, `exQty_${v}`) })).filter((x) => x.quantity > 0);
  const method = str(f, 'payMethod') as 'cash' | 'bank_transfer' | 'wallet' | '';
  const input: CompleteInput = { dispositions, exchange, exchangePayment: method && str(f, 'payAmount') ? { method, amountCents: cents(f, 'payAmount') } : null, cashSessionId: str(f, 'cashSessionId') ? int(f, 'cashSessionId') : null };
  // An error keeps the replacement search; a second click after the first one completed says it's done, not
  // "Only an open return can be completed." (QA loop 2026-12-03, L1 T-21)
  const find = str(f, 'find');
  const path = find ? `${ret(id)}?${new URLSearchParams({ find })}` : ret(id);
  await run(path, (r) => {
    const x = r as { refund: number; exchangeOrderId: number | null; refundMethod?: string | null; number?: string; already?: boolean };
    if (x.already) return 'This return is already completed.';
    // A bank transfer refund still has to be sent: say so, and which reference to use (QA loop 2026-12-03, W5-5)
    if (x.refund > 0 && x.refundMethod === 'bank_transfer') return `Return completed. Now send ${dollars(x.refund)} back to the customer by bank transfer, with ${x.number} in the reference.`;
    return `Return completed.${x.exchangeOrderId ? ' Exchange order made.' : ''}${x.refund > 0 ? ` ${dollars(x.refund)} refunded.` : ''}`;
  }, async () => {
    if (input.exchangePayment && Number.isNaN(input.exchangePayment.amountCents)) throw new ReturnError(MONEY_INPUT_ERROR); // (QA loop 2026-12-03, SO3-1)
    try {
      return await completeReturn(actor, id, input);
    } catch (e) {
      const [now] = e instanceof ReturnError ? await withOrg((tx) => tx.select({ status: returns.status }).from(returns).where(eq(returns.id, id)), actor.organisationId) : [];
      if (now?.status === 'closed') return { refund: 0, exchangeOrderId: null, already: true };
      throw e;
    }
  }, () => ret(id));
}
