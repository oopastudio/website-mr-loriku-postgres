import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ipFromHeaders } from '@/lib/client-ip';
import { parseContactBody } from '@/app/api/contact/_validate';
import { tooMany } from '@/app/api/quote/_store';
import { renderEmail } from '@/lib/email/templates';

// Pre-production test 13 Dec 2026: findings 1 (contact form saved nothing), 7 (rate limits trusted the client's
// leftmost X-Forwarded-For) and 15 (newsletter sign-ups thrown away). No database: the saving functions are mocked.

const saved = vi.hoisted(() => ({ contact: [] as unknown[], newsletter: [] as unknown[], fail: false }));
vi.mock('@/modules/enquiries/service', () => ({
  saveContactMessage: vi.fn(async (c: unknown, ctx: unknown) => {
    if (saved.fail) throw new Error('db down');
    saved.contact.push({ c, ctx });
    return { id: 1 };
  }),
  saveNewsletterSignup: vi.fn(async (email: string, tags: string[], ctx: unknown) => {
    if (saved.fail) throw new Error('db down');
    saved.newsletter.push({ email, tags, ctx });
    return { created: true };
  }),
}));

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('client address (finding 7)', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('uses X-Real-IP, else the rightmost X-Forwarded-For hop, never the leftmost', () => {
    expect(ipFromHeaders(h({ 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }))).toBe('203.0.113.9');
    expect(ipFromHeaders(h({ 'x-forwarded-for': '10.8.1.1, 203.0.113.9' }))).toBe('203.0.113.9');
    expect(ipFromHeaders(h({ 'x-forwarded-for': ' 203.0.113.9 ' }))).toBe('203.0.113.9');
    expect(ipFromHeaders(h({}))).toBeNull();
  });

  it('a rotated leftmost X-Forwarded-For no longer gets past a per-address limit', () => {
    const bucket = `t-${Math.random()}`;
    // The client rotates its own hop; our proxy appends the real address it saw
    const codes = Array.from({ length: 30 }, (_, i) => tooMany(new Request('http://x/', { headers: { 'x-forwarded-for': `10.8.${i}.1, 198.51.100.7` } }), bucket, 5));
    expect(codes.filter((limited) => !limited)).toHaveLength(5);
    expect(codes.slice(5).every(Boolean)).toBe(true);
    // Someone else, behind the same proxy, still gets through
    expect(tooMany(new Request('http://x/', { headers: { 'x-forwarded-for': '10.8.0.1, 198.51.100.8' } }), bucket, 5)).toBe(false);
  });
});

describe('contact validation', () => {
  it('reports a 20,001-character field once, not also as blank or invalid', () => {
    const long = 'x'.repeat(20_001);
    expect(parseContactBody({ form_type: 'contact', contact: { email: 'a@b.co', body: long } }).errors).toEqual(['body is too long.']);
    expect(parseContactBody({ form_type: 'contact', contact: { email: `${long}@b.co`, body: 'hi' } }).errors).toEqual(['email is too long.']);
  });
});

describe('contact form route (finding 1)', () => {
  beforeEach(() => {
    saved.contact.length = 0;
    saved.newsletter.length = 0;
    saved.fail = false;
  });

  it('saves the message before saying ok, with the real address', async () => {
    const { POST } = await import('@/app/api/contact/route');
    const res = await POST(post('/api/contact', { form_type: 'contact', contact: { name: 'Ana', email: 'ana@example.test', body: 'Hello' } }, { 'x-real-ip': '192.0.2.10' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(saved.contact).toEqual([{ c: { name: 'Ana', email: 'ana@example.test', body: 'Hello' }, ctx: { ip: '192.0.2.10' } }]);
  });

  it('says it failed when the message could not be saved', async () => {
    saved.fail = true;
    const { POST } = await import('@/app/api/contact/route');
    const res = await POST(post('/api/contact', { form_type: 'contact', contact: { email: 'ana@example.test', body: 'Hello' } }, { 'x-real-ip': '192.0.2.11' }));
    expect(res.status).toBe(500);
    expect((await res.json()).ok).toBe(false);
  });

  it('saves an after-form sign-up as a newsletter sign-up', async () => {
    const { POST } = await import('@/app/api/contact/route');
    const res = await POST(post('/api/contact', { form_type: 'customer', contact: { email: 'ana@example.test', tags: 'newsletter,after-form' } }, { 'x-real-ip': '192.0.2.12' }));
    expect(res.status).toBe(200);
    expect(saved.newsletter).toEqual([{ email: 'ana@example.test', tags: ['newsletter', 'after-form'], ctx: { ip: '192.0.2.12' } }]);
    expect(saved.contact).toHaveLength(0);
  });

  it('is rate-limited per address: 5 in 10 minutes', async () => {
    const { POST } = await import('@/app/api/contact/route');
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await POST(post('/api/contact', { form_type: 'contact', contact: { email: 'a@example.test', body: `m${i}` } }, { 'x-forwarded-for': `10.1.${i}.1, 192.0.2.13` }))).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429, 429, 429]);
  });

  it('emails the shop with the message (template renders)', () => {
    const e = renderEmail('contact_message', { name: 'Ana', email: 'ana@example.test', phone: '', extra: 'Organisation: Acme', message: 'Need 40 polos' }, { site: 'https://mrloriku.test' });
    expect(e.subject).toContain('Ana');
    expect(e.text).toContain('Need 40 polos');
    expect(e.text).toContain('Organisation: Acme');
  });
});

describe('newsletter route (finding 15)', () => {
  beforeEach(() => {
    saved.newsletter.length = 0;
    saved.fail = false;
  });

  it('saves the sign-up with its tags before saying ok', async () => {
    const { POST } = await import('@/app/api/newsletter/route');
    const res = await POST(post('/api/newsletter', { email: ' Ana@Example.test ', tags: ['newsletter', 'footer'] }, { 'x-real-ip': '192.0.2.20' }));
    expect(res.status).toBe(200);
    expect(saved.newsletter).toEqual([{ email: 'Ana@Example.test', tags: ['newsletter', 'footer'], ctx: { ip: '192.0.2.20' } }]);
  });

  it('fails visibly when it could not be saved, and is rate-limited', async () => {
    const { POST } = await import('@/app/api/newsletter/route');
    saved.fail = true;
    expect((await POST(post('/api/newsletter', { email: 'a@example.test' }, { 'x-real-ip': '192.0.2.21' }))).status).toBe(500);
    saved.fail = false;
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await POST(post('/api/newsletter', { email: `n${i}@example.test` }, { 'x-real-ip': '192.0.2.22' }))).status);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
