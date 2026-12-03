'use server';

import { redirect } from 'next/navigation';
import { clearCustomerCookie, customerToken, requireCustomer } from '@/lib/auth/customer';
import { OrderError, cancelOrder } from '@/modules/orders/checkout';
import { ReturnError, createReturn, type ReturnReason } from '@/modules/orders/returns';
import { PortalError, deleteCustomerAccount, signOutCustomer } from '@/modules/portal/auth';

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
  // A double click: the first click cancelled it, so the second is not an error (QA loop 2026-12-03, W4-17)
  await run(`/account/orders/${id}`, 'Your order is cancelled.', () => cancelOrder({ customer: s }, id, str(f, 'reason') || 'Cancelled by the customer').catch((e) => {
    if (e instanceof OrderError && e.message === 'This order is already cancelled.') return;
    throw e;
  }));
}

export async function requestReturnAction(f: FormData) {
  const s = await requireCustomer();
  const id = Number(str(f, 'orderId'));
  const lines = [...f.keys()].filter((k) => k.startsWith('qty_')).map((k) => ({ orderLineId: Number(k.slice(4)), quantity: Number(str(f, k) || 0), reason: str(f, `reason_${k.slice(4)}`) as ReturnReason /* no default: createReturn asks for one (QA loop 2026-12-03, W5-10) */ })).filter((l) => l.quantity > 0);
  const refundTo = str(f, 'refundTo') === 'store_credit' ? 'store_credit' : 'original';
  await run(`/account/orders/${id}`, 'Return requested. We’ll email you about bringing the items in.', () => createReturn({ customer: s }, { orderId: id, lines, refundTo, note: str(f, 'note') }));
}

export async function deleteAccountAction(f: FormData) {
  const s = await requireCustomer();
  if (str(f, 'confirm').toUpperCase() !== 'DELETE') redirect(back('/account', { error: 'Type DELETE to confirm.' }));
  await deleteCustomerAccount(s.account.id);
  await clearCustomerCookie();
  redirect('/?deleted=1');
}
