import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { ipFromHeaders } from '@/lib/client-ip';
import { requirePermission } from '@/lib/permissions';
import type { Permission } from '@/lib/permissions/matrix';
import { resolveSession, SESSION_IDLE_MS, type SessionInfo } from '@/modules/identity/service';

// The back-office session cookie (spec section 10): HttpOnly, Secure, SameSite=Strict, holding a random
// token whose SHA-256 is all the database keeps. In production the __Host- prefix pins it to this host.

const PROD = process.env.NODE_ENV === 'production';
export const STAFF_COOKIE = PROD ? '__Host-ml_staff' : 'ml_staff';

export async function setStaffCookie(token: string) {
  (await cookies()).set(STAFF_COOKIE, token, { httpOnly: true, secure: PROD, sameSite: 'strict', path: '/', maxAge: SESSION_IDLE_MS / 1000 });
}

export async function clearStaffCookie() {
  (await cookies()).delete(STAFF_COOKIE);
}

export async function staffToken() {
  return (await cookies()).get(STAFF_COOKIE)?.value;
}

/** Once per request: the signed-in staff member, or null. */
export const getStaffSession = cache(async (): Promise<SessionInfo | null> => resolveSession(await staffToken()));

/** For back-office pages and actions: sends people who aren't fully signed in to the right step. */
export async function requireStaff(): Promise<SessionInfo> {
  const s = await getStaffSession();
  if (!s) redirect('/staff/login');
  if (!s.twoFactorPassed) redirect('/staff/two-factor');
  return s;
}

/** requireStaff + requirePermission in one call, for server actions. */
export async function requireStaffPermission(permission: Permission, opts: { locationId?: number | null } = {}) {
  const s = await requireStaff();
  return { session: s, decision: requirePermission(s.actor, permission, opts) };
}

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return ipFromHeaders(h); // x-real-ip / our proxy's hop, never the client-set leftmost (finding 7)
}

export async function clientContext() {
  return { ip: await clientIp(), userAgent: (await headers()).get('user-agent') };
}
