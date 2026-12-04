'use server';

import { redirect } from 'next/navigation';
import { clearCustomerCookie, customerToken, requireCustomer } from '@/lib/auth/customer';
import { OrderError, cancelOrder } from '@/modules/orders/checkout';
import { ReturnError, createReturn, type ReturnReason } from '@/modules/orders/returns';
import { IdempotencyConflict } from '@/lib/idempotency';
import { QuoteError, openQuoteLink } from '@/modules/orders/quotes';
import { PortalError, deleteCustomerAccount, signOutCustomer } from '@/modules/portal/auth';
import { CHANGE_SENT, requestDetailsChange } from '@/modules/portal/change-requests';
import { withOrg } from '@/lib/db/client';
import { isLogoPath, LOGO_PATH, readLogo } from '@/app/api/embroidery/_logos';
import { LogoError, addLogo, ownerOf, removeLogo } from '@/modules/portal/logos';

// Portal actions. Each one re-reads the signed-in customer; the modules check what that customer may do.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>, next?: string): Promise<never> {
  let target: string;
  try {
    await fn();
    target = back(next ?? path, { ok });
  } catch (e) {
    if (e instanceof PortalError || e instanceof LogoError || e instanceof OrderError || e instanceof ReturnError || e instanceof QuoteError) target = back(path, { error: e.message });
    else if (e instanceof IdempotencyConflict) target = back(path, { error: 'That form was already sent. Reload the page to send another request.' }); // (Han, 3 Dec 2026)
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

/** Opens one of the customer's quotes with a fresh link (Han, 3 Dec 2026). */
export async function openQuoteAction(f: FormData) {
  const s = await requireCustomer();
  let target: string;
  try {
    target = (await openQuoteLink({ accountId: s.account.id, email: s.account.email, companyId: s.companyUser && s.company ? s.company.id : null }, Number(str(f, 'quoteId')))).path;
  } catch (e) {
    if (!(e instanceof QuoteError)) throw e;
    target = back('/account', { error: e.message });
  }
  redirect(target);
}

/** "Ask to change my details" (Han, 3 Dec 2026): staff get the request and make the change by hand. */
export async function changeRequestAction(f: FormData) {
  const s = await requireCustomer();
  await run('/account', CHANGE_SENT, () => requestDetailsChange(s, { field: str(f, 'field'), value: str(f, 'value'), reason: str(f, 'reason') }, { key: str(f, 'key').slice(0, 128) || undefined }));
}

// (Han, 4 Dec 2026) Logos saved on the account. The file is uploaded first (PNG only, checked by its bytes); this
// saves it with its name. It is not set up until staff have digitised it, so its first order pays the setup fee.
export async function addLogoAction(f: FormData) {
  const s = await requireCustomer();
  const path = str(f, 'path');
  await run('/account', 'Your logo is saved.', async () => {
    if (!isLogoPath(path) || !path.endsWith('.png') || !(await readLogo(path.slice(LOGO_PATH.length)))) throw new LogoError('Upload your logo as a PNG file.');
    await withOrg((tx) => addLogo(tx, s.account.organisationId, ownerOf(s), { name: str(f, 'name'), file: path.slice(LOGO_PATH.length), addedBy: 'customer' }));
  });
}

export async function removeLogoAction(f: FormData) {
  const s = await requireCustomer();
  await run('/account', 'The logo is removed from your account.', () => withOrg((tx) => removeLogo(tx, ownerOf(s), Number(str(f, 'id')))));
}
