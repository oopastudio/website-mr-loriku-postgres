import { describe, expect, it } from 'vitest';
import { tooMany } from '../app/api/quote/_store';

// Pre-production test 13 Dec 2026, finding 7: if the proxy doesn't pass the real address, a client can rotate
// X-Real-IP / X-Forwarded-For; the site-wide cap (20x the per-address limit) still stops a flood.
describe('rate-limit backstop', () => {
  it('caps a bucket site-wide even when every request claims a new address', () => {
    const req = (i: number) => new Request('http://x/', { headers: { 'x-real-ip': `10.0.${i >> 8}.${i & 255}` } });
    let allowed = 0;
    for (let i = 0; i < 300; i++) if (!tooMany(req(i), 'backstop-test', 5)) allowed++;
    expect(allowed).toBe(100);
  });
});
