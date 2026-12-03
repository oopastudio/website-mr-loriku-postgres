import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { CUSTOMER_SESSION_MS, resolveCustomerSession, type CustomerSession } from '@/modules/portal/auth';

// The customer portal cookie: a separate realm from the staff cookie (its own name, table and lookup).
// SameSite=Lax so a link in an email opens the portal signed in.

const PROD = process.env.NODE_ENV === 'production';
export const CUSTOMER_COOKIE = PROD ? '__Host-ml_customer' : 'ml_customer';

export async function setCustomerCookie(token: string) {
  (await cookies()).set(CUSTOMER_COOKIE, token, { httpOnly: true, secure: PROD, sameSite: 'lax', path: '/', maxAge: CUSTOMER_SESSION_MS / 1000 });
}

export async function clearCustomerCookie() {
  const jar = await cookies();
  jar.delete(CUSTOMER_COOKIE);
  jar.delete(BUSINESS_HINT_COOKIE);
}

/** A readable hint (no secret) that a business or reseller is signed in, so shop pages only ask for "Your price"
 * when there is one to show. The prices themselves come from the server for the real session. */
export const BUSINESS_HINT_COOKIE = 'ml_biz';
export async function setBusinessHint(accountType: string | null | undefined) {
  const jar = await cookies();
  if (accountType === 'business' || accountType === 'reseller') jar.set(BUSINESS_HINT_COOKIE, '1', { httpOnly: false, secure: PROD, sameSite: 'lax', path: '/', maxAge: CUSTOMER_SESSION_MS / 1000 });
  else if (jar.get(BUSINESS_HINT_COOKIE)) jar.delete(BUSINESS_HINT_COOKIE);
}

export async function customerToken() {
  return (await cookies()).get(CUSTOMER_COOKIE)?.value;
}

/** Once per request: the signed-in customer, or null. */
export const getCustomerSession = cache(async (): Promise<CustomerSession | null> => resolveCustomerSession(await customerToken()));

export async function requireCustomer(next = '/account'): Promise<CustomerSession> {
  const s = await getCustomerSession();
  if (!s) redirect(`/account/login?next=${encodeURIComponent(next)}`);
  return s;
}
