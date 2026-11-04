import { afterEach, describe, expect, it } from 'vitest';
import { sendEmail } from '@/lib/email/send';
import { EMAIL_TEMPLATES, renderEmail } from '@/lib/email/templates';
import type { OutboxMessage } from '@/lib/outbox';
import { ORG } from './helpers';

// Email through Resend: every template renders, user text is escaped, the request carries the idempotency
// key, 'owner' finds the Owners, and a refused send throws so the outbox retries it.

const ctx = { site: 'https://mrloriku.test', orderUrl: 'https://mrloriku.test/order/ORD-26-00001?k=x' };
const msg = (payload: object, id = 42): OutboxMessage => ({ id, organisationId: ORG, topic: 'email.send', payload, attempts: 1, maxAttempts: 8 });
const ok = () => new Response('{"id":"x"}', { status: 200 });

describe('email templates', () => {
  it('renders every template the app sends', () => {
    const params = { code: '123456', number: 'ORD-26-00001', order: 'ORD-26-00001', total: '45.00', method: 'bank_transfer', deposit: '0.00', link: '/quote/abc', name: 'Ana', company: 'Acme', days: 7, due: '10.00', docket: 'DOC-1', receivedBy: 'Joao', job: 'JOB-1', refund: '5.00', to: 'store_credit', minutes: 10, version: 2, validUntil: '2026-11-15', amount: '20.00' };
    for (const t of EMAIL_TEMPLATES) {
      const e = renderEmail(t, params, ctx);
      expect(e.subject.length, t).toBeGreaterThan(5);
      expect(e.text, t).not.toContain('undefined');
      expect(e.html, t).toContain('<!doctype html>');
    }
    expect(() => renderEmail('nope', {}, ctx)).toThrow(/Unknown email template/);
  });

  it('escapes what customers and staff typed, and makes links absolute', () => {
    const e = renderEmail('order_declined', { number: 'ORD-1', note: '<script>x</script>' }, ctx);
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;script&gt;');
    expect(renderEmail('quote_sent', { number: 'QT-1', link: '/quote/abc' }, ctx).text).toContain('https://mrloriku.test/quote/abc');
    const ready = renderEmail('order_ready', { number: 'ORD-1', code: '654321', days: 7, due: '0.00' }, ctx);
    expect(ready.text).toContain('654321');
    expect(ready.text).not.toContain('Still to pay');
  });
});

describe('sending through Resend', () => {
  const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
  const restore = (k: string, v: string | undefined) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  afterEach(() => { restore('RESEND_API_KEY', saved.key); restore('EMAIL_FROM', saved.from); });

  it('posts the email with the outbox id as idempotency key and a link to the order', async () => {
    process.env.RESEND_API_KEY = 're_test';
    process.env.EMAIL_FROM = 'Mr. Loriku <orders@mrloriku.test>';
    const calls: { url: string; init: RequestInit }[] = [];
    await sendEmail(msg({ to: 'ana@test.invalid', template: 'order_ready', params: { number: 'ORD-26-00001', code: '111222', days: 7, due: '0.00' } }), async (url, init) => { calls.push({ url: String(url), init: init! }); return ok(); });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    const h = calls[0].init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer re_test');
    expect(h['Idempotency-Key']).toBe('outbox-42');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({ from: 'Mr. Loriku <orders@mrloriku.test>', to: ['ana@test.invalid'] });
    expect(body.text).toContain('111222');
    expect(body.html).toMatch(/\/order\/ORD-26-00001\?k=/);
  });

  it('sends Owner emails to the active Owners', async () => {
    process.env.RESEND_API_KEY = 're_test';
    let to: string[] = [];
    await sendEmail(msg({ to: 'owner', template: 'approval_waiting', params: { number: 'APR-26-00001', minutes: 10 } }), async (_u, init) => { to = JSON.parse(String(init!.body)).to; return ok(); });
    expect(to).toContain('owner@mrloriku.test');
  });

  it('throws when Resend refuses, so the outbox retries', async () => {
    process.env.RESEND_API_KEY = 're_test';
    await expect(sendEmail(msg({ to: 'ana@test.invalid', template: 'sign_in_code', params: { code: '1' } }), async () => new Response('rate limited', { status: 429 }))).rejects.toThrow(/Resend 429/);
  });

  it('logs instead of sending when no key is set', async () => {
    delete process.env.RESEND_API_KEY;
    let called = false;
    await sendEmail(msg({ to: 'ana@test.invalid', template: 'sign_in_code', params: { code: '1' } }), async () => { called = true; return ok(); });
    expect(called).toBe(false);
  });
});
