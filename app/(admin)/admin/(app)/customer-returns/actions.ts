'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError, requestApproval } from '@/modules/approvals/service';
import { InventoryError } from '@/modules/inventory/service';
import { OrderError } from '@/modules/orders/checkout';
import { PricingError } from '@/modules/orders/pricing';
import { completeReturn, createReturn, DISPOSITIONS, ReturnError, reviewReturn, type CompleteInput, type ReturnInput, type ReturnReason } from '@/modules/orders/returns';

// Server actions for customer returns. The module checks the permission (return.create, order.manage)
// and writes the audit rows; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => { const v = Number(str(f, k).replace(/[,\s$]/g, '') || 0); return Number.isFinite(v) ? Math.round(v * 100) : NaN; };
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
  const lines = f.getAll('lineId').map(Number).map((lid) => ({ orderLineId: lid, quantity: int(f, `qty_${lid}`), reason: str(f, `reason_${lid}`) as ReturnReason })).filter((l) => l.quantity > 0);
  const input: ReturnInput = { orderId, lines, refundTo: str(f, 'refundTo') as ReturnInput['refundTo'], note: str(f, 'note'), approvalId: str(f, 'approvalId') ? int(f, 'approvalId') : null };
  await run(`/admin/customer-returns/new?order=${orderId}`, (r) => `Return ${(r as { number: string }).number} opened. Check the items in, then complete it.`, () => createReturn({ staff: actor, source: 'back_office' }, input), (r) => ret((r as { id: number }).id));
}

/** For roles that need a Manager's approval to take a return (Cashier, Sales Staff). */
export async function requestReturnApprovalAction(f: FormData) {
  const { actor } = await requireStaff();
  const orderId = int(f, 'orderId');
  await run(`/admin/customer-returns/new?order=${orderId}`, 'Approval requested. A Manager has been notified; come back here once it is approved.',
    () => withOrg((tx) => requestApproval(tx, actor, { type: 'return', refType: 'order', refId: String(orderId), amountCents: cents(f, 'amount') || null, details: { order: str(f, 'orderNumber') }, reason: str(f, 'reason'), note: str(f, 'note'), locationId: int(f, 'locationId') || null }), actor.organisationId));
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
  await run(ret(id), (r) => { const x = r as { refund: number; exchangeOrderId: number | null }; return `Return completed.${x.exchangeOrderId ? ' Exchange order made.' : ''}${x.refund > 0 ? ` ${dollars(x.refund)} refunded.` : ''}`; }, () => completeReturn(actor, id, input));
}
