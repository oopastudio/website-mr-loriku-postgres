// The visitor's address, for per-IP rate limits and audit rows (pre-production test 13 Dec 2026, finding 7).
// The browser can send any X-Forwarded-For it likes; a proxy in front of the app adds the address it saw to the
// END of the list. So the leftmost hop is the client's own claim and must never be trusted: rotating it got
// 30 of 30 OTP and quote requests past limits of 10 and 5. We take, in order:
//   1. X-Real-IP, which the proxy sets (overwriting anything the client sent) to the address it saw;
//   2. the rightmost X-Forwarded-For hop, the one our proxy appended.
// Deployment assumption: exactly one proxy (Hostinger's) in front of Node that sets X-Real-IP or appends to
// X-Forwarded-For. Without a proxy (local dev) both headers come from the client, which only matters locally.

type HeaderSource = { get(name: string): string | null };

const clean = (v: string | null | undefined) => {
  const s = v?.trim();
  return s ? s.slice(0, 64) : null;
};

/** The client address from request headers, or null when neither header is present. */
export function ipFromHeaders(h: HeaderSource): string | null {
  const real = clean(h.get('x-real-ip'));
  if (real) return real;
  const hops = (h.get('x-forwarded-for') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return clean(hops[hops.length - 1]);
}

/** Same, from a Request (route handlers). */
export const requestIp = (req: Request) => ipFromHeaders(req.headers);
