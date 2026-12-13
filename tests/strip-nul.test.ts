import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { jsonBody, searchWithoutNul, stripNul } from '@/lib/strip-nul';
import { readJson } from '@/app/api/contact/_validate';
import { middleware } from '@/middleware';

// Postgres test 14 Dec 2026: a NUL character (U+0000) in a form field or the staff order search failed with a
// server error, because Postgres refuses NUL in text. It is now removed on the way in.

const post = (body: string) => new Request('http://localhost/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body });

describe('NUL characters in input', () => {
  it('stripNul removes NUL from strings, keys and nested values and leaves the rest alone', () => {
    expect(stripNul('a\u0000b\u0000')).toBe('ab');
    expect(stripNul({ 'na\u0000me': 'x\u0000', n: 1, ok: true, none: null, list: ['\u0000a', { deep: 'b\u0000' }] }))
      .toEqual({ name: 'x', n: 1, ok: true, none: null, list: ['a', { deep: 'b' }] });
  });

  it('JSON bodies from the contact, quote and account forms arrive without NUL', async () => {
    const raw = JSON.stringify({ contact: { email: 'a\u0000@b.tl', body: 'hi\u0000' } });
    expect(raw).toContain('\\u0000');
    expect(await readJson(post(raw))).toEqual({ contact: { email: 'a@b.tl', body: 'hi' } });
    expect(await jsonBody(post(JSON.stringify({ email: '\u0000x@y.tl' })))).toEqual({ email: 'x@y.tl' });
  });

  it('a body that is not JSON still fails as before', async () => {
    await expect(jsonBody(post('not json'))).rejects.toThrow();
    expect(await readJson(post('not json'))).toBeNull();
  });

  it('searchWithoutNul only answers when there is a NUL to remove', () => {
    expect(searchWithoutNul('?q=abc&page=2')).toBeNull();
    expect(searchWithoutNul('?q=%00')).toBe('q=');
    expect(searchWithoutNul('?q=ab%00c&page=2')).toBe('q=abc&page=2');
  });

  it('middleware redirects an address with %00 to the same address without it', () => {
    const res = middleware(new NextRequest('http://localhost/staff/orders?q=%00ORD%00&page=1'));
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('http://localhost/staff/orders?q=ORD&page=1');
    expect(middleware(new NextRequest('http://localhost/staff/orders?q=ORD')).status).not.toBe(308);
  });
});
