'use server';

import { redirect } from 'next/navigation';
import { clearCustomerCookie, customerToken, requireCustomer } from '@/lib/auth/customer';
import { OrderError, buyerDecision, cancelOrder } from '@/modules/orders/checkout';
import { ReturnError, createReturn, type ReturnReason } from '@/modules/orders/returns';
import { PortalError, deleteCustomerAccount, setCompanyUser, signOutCustomer } from '@/modules/portal/auth';

// Portal actions. Each one re-reads the signed-in customer; the modules check what that customer may do.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>, next?: string): Promise<never> {
  let target: string;
  try {
    await fn();
    target = back(next ?? path, { ok });
  } catch (e) {
    if (e instanceof PortalError || e instanceof OrderError || e instanceof ReturnError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

export async function signOutAction() {
  await signOutCustomer(await customerToken());
  await clearCustomerCookie();
  redirect('/');
}

export async function cancelOrderAction(f: FormData) {
  const s = await requireCustomer();
  const id = Number(str(f, 'orderId'));
  await run(`/account/orders/${id}`, 'Your order is cancelled.', () => cancelOrder({ customer: s }, id, str(f, 'reason') || 'Cancelled by the customer'));
}

export async function buyerApproveAction(f: FormData) {
  f.set('decision', 'approve');
  return buyerDecisionAction(f);
}

export async function buyerRejectAction(f: FormData) {
  f.set('decision', 'reject');
  return buyerDecisionAction(f);
}

export async function buyerDecisionAction(f: FormData) {
  const s = await requireCustomer();
  const id = Number(str(f, 'orderId'));
  const raw = str(f, 'decision');
  const back = str(f, 'back') || `/account/orders/${id}`;
  if (raw !== 'approve' && raw !== 'reject') redirect(`${back}${back.includes('?') ? '&' : '?'}error=${encodeURIComponent('Choose Approve or Reject. Nothing was changed.')}`);
  const decision = raw;
  await run(str(f, 'back') || `/account/orders/${id}`, decision === 'approve' ? 'Order approved.' : 'Order rejected.', () => buyerDecision(s, id, decision));
}

export async function requestReturnAction(f: FormData) {
  const s = await requireCustomer();
  const id = Number(str(f, 'orderId'));
  const lines = [...f.keys()].filter((k) => k.startsWith('qty_')).map((k) => ({ orderLineId: Number(k.slice(4)), quantity: Number(str(f, k) || 0), reason: (str(f, `reason_${k.slice(4)}`) || 'change_of_mind') as ReturnReason })).filter((l) => l.quantity > 0);
  const refundTo = str(f, 'refundTo') === 'store_credit' ? 'store_credit' : 'original';
  await run(`/account/orders/${id}`, 'Return requested. We’ll email you about bringing the items in.', () => createReturn({ customer: s }, { orderId: id, lines, refundTo, note: str(f, 'note') }));
}

export async function setCompanyUserAction(f: FormData) {
  const s = await requireCustomer();
  const limit = str(f, 'limit');
  const role = (['buyer_admin', 'buyer', 'viewer'].includes(str(f, 'role')) ? str(f, 'role') : 'buyer') as 'buyer_admin' | 'buyer' | 'viewer';
  await run('/account', 'User saved.', () => setCompanyUser(s, { email: str(f, 'email'), name: str(f, 'name'), role, approvalLimitCents: limit ? Math.round(Number(limit) * 100) : null, password: str(f, 'password') || undefined, active: f.get('active') !== 'off' }));
}

export async function deleteAccountAction(f: FormData) {
  const s = await requireCustomer();
  if (str(f, 'confirm').toUpperCase() !== 'DELETE') redirect(back('/account', { error: 'Type DELETE to confirm.' }));
  await deleteCustomerAccount(s.account.id);
  await clearCustomerCookie();
  redirect('/?deleted=1');
}
