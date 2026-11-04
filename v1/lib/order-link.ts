import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

// A guest can follow their order without an account: the confirmation link carries a signature of the
// order number, so nobody can read another order by changing the number.

const sig = (number: string) => createHmac('sha256', process.env.APP_SECRET ?? '').update(`order:${number}`).digest('base64url').slice(0, 22);
export const orderLink = (number: string) => `/order/${encodeURIComponent(number)}?k=${sig(number)}`;
export function checkOrderLink(number: string, k: string | undefined) {
  const want = Buffer.from(sig(number));
  const got = Buffer.from(k ?? '');
  return got.length === want.length && timingSafeEqual(got, want);
}
