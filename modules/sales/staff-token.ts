// Till staff tokens (29 Nov test, R2-H7). When a till unlocks online with a PIN, the server signs a short-lived
// token naming that staff member and that device. Online operations carry it, so the server no longer takes the
// till's word for who did a sale or a cash movement. Work done after an offline unlock (PIN checked on the device)
// has no token; it is still accepted, and flagged "staff unverified".
// Form: {staffId}.{expiresAtMs}.{HMAC-SHA256 over org, device, staff and expiry, keyed with APP_SECRET}.

import { createHmac, timingSafeEqual } from 'node:crypto';

/** One shift: the till locks when a token runs out, and the next online PIN unlock issues a new one. */
export const STAFF_TOKEN_TTL_MS = 12 * 3600_000;

type Signer = { organisationId: number; deviceId: number };

function mac(ctx: Signer, staffId: number, exp: number) {
  const secret = process.env.APP_SECRET;
  if (!secret) throw new Error('APP_SECRET must be set');
  return createHmac('sha256', secret).update(`till-staff:v1:${ctx.organisationId}:${ctx.deviceId}:${staffId}:${exp}`).digest('base64url');
}

export function signStaffToken(ctx: Signer, staffId: number, now = Date.now()) {
  const exp = now + STAFF_TOKEN_TTL_MS;
  return `${staffId}.${exp}.${mac(ctx, staffId, exp)}`;
}

/** Valid when signed for this device and this staff member, and not expired at `at` (when the work was done). */
export function checkStaffToken(ctx: Signer, staffId: number, token: string, at: Date): 'ok' | 'expired' | 'mismatch' {
  const [sid, expRaw, sig] = token.split('.');
  const exp = Number(expRaw);
  if (!sid || !sig || !Number.isSafeInteger(exp) || Number(sid) !== staffId) return 'mismatch';
  const want = Buffer.from(mac(ctx, staffId, exp));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return 'mismatch';
  return exp < at.getTime() ? 'expired' : 'ok';
}
