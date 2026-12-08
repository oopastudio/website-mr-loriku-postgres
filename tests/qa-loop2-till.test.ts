import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { notifications } from '@/modules/approvals/schema';
import { decideRequest } from '@/modules/approvals/service';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orders, payments } from '@/modules/sales/schema';
import { markReceived, parseStatement } from '@/modules/finance/service';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { POST as approvalsPost } from '@/app/api/v1/till/approvals/route';
import type { Actor } from '@/lib/permissions';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// QA loop 2026-12-03, iteration 2 (till and finance): server-side regressions for TF2-1, TF2-4, TF2-5, TF2-6,
// TF2-8, TF2-9, TF2-11 and TF2-12. The till screen parts (TF2-2, TF2-3, TF2-7) were checked in the browser.

let ctx: TillContext;
let deviceKey = '';
let seq = 0;
let sessionId = '';
let manager: Actor;
let accountant: Actor;
let cashier = { id: 0, token: '' };
let item: { variantId: number; price: number; title: string };

const num = () => saleNumber(ctx.till.code, ++seq, new Date(), false);
const now = () => new Date().toISOString();
type SaleOp = Extract<TillOp, { kind: 'sale' }>;
const sale = (o: Partial<SaleOp> = {}): SaleOp => ({
  kind: 'sale', id: randomUUID(), number: num(), sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(),
  lines: [{ variantId: item.variantId, title: item.title, quantity: 1, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0,
  payments: [{ method: 'cash', amountCents: item.price, tenderedCents: item.price }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];
const post = (body: Record<string, unknown>) => approvalsPost(new Request('http://till.test/api/v1/till/approvals', { method: 'POST', headers: { 'X-Device-Key': deviceKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
const ask = async (type: 'discount' | 'void', refType: string, refId: string, amountCents: number, details: Record<string, unknown>) => {
  const r = await post({ action: 'request', staffId: cashier.id, staffToken: cashier.token, type, refType, refId, amountCents, details, reason: type === 'void' ? 'Wrong items' : 'Loyal customer', clientId: `${type}:${randomUUID()}`, sessionId });
  expect(r.status).toBe(200);
  const a = await r.json();
  await withOrg((tx) => decideRequest(tx, manager, a.id, { decision: 'approve' }));
  return a.id as number;
};

beforeAll(async () => {
  const owner = await seededActor('owner');
  manager = await seededActor('manager');
  accountant = await seededActor('accountant');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `R${uid().slice(0, 4).toUpperCase()}-01`, name: 'QA loop 2 till test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  deviceKey = token;
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 1500`).limit(1));
  item = { variantId: row.variantId, price: row.price!, title: 'QA2 polo' };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  // Opened an hour ago, so a sale can be dated before it but inside the till's offline limit
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date(Date.now() - 3600_000).toISOString(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

describe('TF2-1: voiding a sale whose transfer never arrived', () => {
  it('cancels the waiting transfer instead of refunding it, and it can no longer be marked received', async () => {
    const op = sale({ customer: { name: 'QA2 Maria' }, payments: [{ method: 'bank_transfer', amountCents: item.price }] });
    expect((await one(op)).ok).toBe(true);
    const approvalId = await ask('void', 'order', op.id, 0, { number: op.number });
    const v = await one({ kind: 'void', id: randomUUID(), orderId: op.id, sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(), reason: 'Wrong items', approvalId });
    expect(v).toMatchObject({ ok: true, result: { refundCents: 0 } });
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)));
    const ps = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, o.id)));
    // No refund row for money that never came in; the transfer itself is cancelled (refunded, positive: "cancelled, never received")
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ status: 'refunded', amountCents: item.price });
    expect(o).toMatchObject({ status: 'cancelled', paidCents: 0 });
    await expect(markReceived(accountant, ps[0].id, `QA2-${uid()}`)).rejects.toThrow(/isn’t waiting for a transfer/);
  });

  it('still refunds money that did come in', async () => {
    const op = sale();
    expect((await one(op)).ok).toBe(true);
    const approvalId = await ask('void', 'order', op.id, item.price, { number: op.number });
    const v = await one({ kind: 'void', id: randomUUID(), orderId: op.id, sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(), reason: 'Wrong items', approvalId });
    expect(v).toMatchObject({ ok: true, result: { refundCents: item.price } });
  });
});

describe('TF2-4: a till with a wrong clock', () => {
  // (Han, 3 Dec 2026: an offline sale within the one-year floor is now accepted and flagged; see till-decisions.test.ts)
  it('refuses a sale dated past the one-year floor', async () => {
    const r = await one(sale({ at: new Date(Date.now() - 400 * 86_400_000).toISOString(), offline: true, staffToken: undefined }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/too far in the past/);
  });

  // (Han, 3 Dec 2026: on the session's own day it is accepted and flagged; a day before is still refused)
  it('refuses a sale dated a day before its cash session opened', async () => {
    const r = await one(sale({ at: new Date(Date.now() - 2 * 86_400_000).toISOString(), offline: true, staffToken: undefined }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/before its cash session opened/);
  });
});

describe('TF2-5: a discount approval covers the sale the Manager saw', () => {
  const details = (qty: number) => ({ items: [{ variantId: item.variantId, title: item.title, sku: 'X', quantity: qty, unitPriceCents: item.price, listPriceCents: item.price, discountCents: 0 }], lines: 1, subtotalCents: item.price * qty, discountCents: 500 });

  it('refuses the sale once the items changed, and accepts it with the same items', async () => {
    const cartId = randomUUID();
    const id = await ask('discount', 'cart', cartId, 500, details(1));
    const pay = (qty: number) => [{ method: 'cash' as const, amountCents: item.price * qty - 500, tenderedCents: item.price * qty - 500 }];
    // The same $5 off, but on two of them: not what was approved
    const swapped = await one(sale({ id: cartId, lines: [{ variantId: item.variantId, title: item.title, quantity: 2, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 500, payments: pay(2), approvals: [{ type: 'discount', id }] }));
    expect(swapped).toMatchObject({ ok: false, code: 'rejected' });
    expect(swapped.error).toMatch(/items or prices changed/);
    const same = await one(sale({ id: cartId, cartDiscountCents: 500, payments: pay(1), approvals: [{ type: 'discount', id }] }));
    expect(same.ok).toBe(true);
  });

  it('holds a request without the item list to the percentage approved', async () => {
    const cartId = randomUUID();
    const id = await ask('discount', 'cart', cartId, 500, { lines: 1, subtotalCents: item.price * 4 });
    // $5 was approved on four times this subtotal: on one item it is four times the percentage
    const r = await one(sale({ id: cartId, cartDiscountCents: 500, payments: [{ method: 'cash', amountCents: item.price - 500, tenderedCents: item.price - 500 }], approvals: [{ type: 'discount', id }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/items or prices changed/);
  });
});

describe('TF2-6 and TF2-11: goods leaving unpaid need someone to collect from', () => {
  it('counts a transfer with no reference as unpaid', async () => {
    const r = await one(sale({ payments: [{ method: 'bank_transfer', amountCents: item.price }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/no reference isn’t money in yet/);
    expect((await one(sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, reference: `QA2-${uid()}`, confirmed: true /* (Han, 3 Dec 2026) */ }] }))).ok).toBe(true);
    expect((await one(sale({ customer: { phone: '+670 7700 1234' }, payments: [{ method: 'bank_transfer', amountCents: item.price }] }))).ok).toBe(true);
  });

  it('does not take spaces for a name or a letter for a phone', async () => {
    const r = await one(sale({ customer: { name: '   ', phone: 'x' }, payments: [{ method: 'cash', amountCents: 50, tenderedCents: 50 }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/name or phone/);
  });
});

describe('TF2-8: a refused sale’s notice can be acted on', () => {
  it('lists the items, says why in plain words, and links somewhere without a session', async () => {
    const op = sale();
    expect((await one(op)).ok).toBe(true);
    // The same operation id with other contents: a till that lost its count
    const again = { ...op, lines: [{ ...op.lines[0], quantity: 2 }], payments: [{ method: 'cash' as const, amountCents: item.price * 2, tenderedCents: item.price * 2 }] };
    expect(await one(again)).toMatchObject({ ok: false, code: 'rejected' });
    const [n] = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, op.id), eq(notifications.recipientStaffId, manager.staffId))));
    expect(n.body).toContain(`2 × ${item.title}`);
    expect(n.body).not.toMatch(/idempotency/i);
    expect(n.body).toMatch(/recorded\. Items:/);
    const lost = sale({ sessionId: randomUUID() });
    expect((await one(lost)).ok).toBe(false);
    const [m] = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, lost.id), eq(notifications.recipientStaffId, manager.staffId))));
    expect(m.href).toBe('/staff/audit?action=till.refused');
  });
});

describe('TF2-9 and TF2-12: dates on bank lines, and the close wording', () => {
  it('refuses a statement line from years ago', () => {
    expect(() => parseStatement('Date,Description,Amount\n15/01/2020,Very old line,14.00\n')).toThrow(/more than a year ago/);
  });

  it('says short or over instead of a minus sign', async () => {
    const r = await one({ kind: 'close_session', id: randomUUID(), sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(), countedCents: 0 });
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/^The count is \$\d+\.\d\d short\. Explain/);
  });
});
