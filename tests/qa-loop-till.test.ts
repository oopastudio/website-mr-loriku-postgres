import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { auditEvents } from '@/lib/audit/schema';
import { registerDevice } from '@/modules/identity/admin';
import { notifications } from '@/modules/approvals/schema';
import { decideRequest } from '@/modules/approvals/service';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orders } from '@/modules/sales/schema';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { POST as approvalsPost } from '@/app/api/v1/till/approvals/route';
import type { Actor } from '@/lib/permissions';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// QA loop 2026-12-03, L1 (till and approvals): server-side regressions for T-1, T-4, T-6, T-8 and T-22.
// The till screen fixes (T-2, T-3, T-5, T-10 to T-16) were checked in the browser.

let ctx: TillContext;
let deviceKey = '';
let seq = 0;
let sessionId = '';
let manager: Actor;
let cashier = { id: 0, token: '', pin: '' };
let item: { variantId: number; price: number };

const num = () => saleNumber(ctx.till.code, ++seq, new Date(), false);
const now = () => new Date().toISOString();
const sale = (o: Partial<Extract<TillOp, { kind: 'sale' }>> = {}): Extract<TillOp, { kind: 'sale' }> => ({
  kind: 'sale', id: randomUUID(), number: num(), sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(),
  lines: [{ variantId: item.variantId, quantity: 1, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0,
  payments: [{ method: 'cash', amountCents: item.price, tenderedCents: item.price }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];
const post = (body: Record<string, unknown>) => approvalsPost(new Request('http://till.test/api/v1/till/approvals', { method: 'POST', headers: { 'X-Device-Key': deviceKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
const askDiscount = (cartId: string, amountCents: number, clientId: string) => post({ action: 'request', staffId: cashier.id, staffToken: cashier.token, type: 'discount', refType: 'cart', refId: cartId, amountCents, details: { items: [] }, reason: 'Loyal customer', clientId, sessionId });

beforeAll(async () => {
  const owner = await seededActor('owner');
  manager = await seededActor('manager');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'QA loop till test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  deviceKey = token;
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 1500`).limit(1));
  item = { variantId: row.variantId, price: row.price! };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '', pin: fresh.pin };
  sessionId = randomUUID();
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

describe('QA loop 2026-12-03: till approvals', () => {
  it('T-1: the same request id for a bigger amount is refused, not handed back as the old approval', async () => {
    const cartId = randomUUID();
    const clientId = `discount:${randomUUID()}`;
    const first = await askDiscount(cartId, 500, clientId);
    expect(first.status).toBe(200);
    const a = await first.json();
    // The reply carries the amounts, so the till stores what was really asked for
    expect(a).toMatchObject({ status: 'pending', amountCents: 500 });
    await withOrg((tx) => decideRequest(tx, manager, a.id, { decision: 'approve' }));
    // A replay of the same request returns it, approved for $5
    const replay = await (await askDiscount(cartId, 500, clientId)).json();
    expect(replay).toMatchObject({ id: a.id, status: 'approved', approvedAmountCents: 500 });
    // The same id for $10 is refused
    const bigger = await askDiscount(cartId, 1000, clientId);
    expect(bigger.status).toBe(400);
    expect((await bigger.json()).error).toMatch(/different amount/);
    // And a $10 sale can't use the $5 approval (the money check the till now mirrors)
    const refused = await one(sale({ id: cartId, cartDiscountCents: 1000, payments: [{ method: 'cash', amountCents: item.price - 1000, tenderedCents: item.price - 1000 }], approvals: [{ type: 'discount', id: a.id }] }));
    expect(refused).toMatchObject({ ok: false, code: 'rejected' });
    expect(refused.error).toMatch(/Only \$5\.00 was approved/);
  });

  it('T-6: after a rejection a new request can be made, and the rejection note comes back', async () => {
    const cartId = randomUUID();
    const first = await (await askDiscount(cartId, 300, `discount:${randomUUID()}`)).json();
    await withOrg((tx) => decideRequest(tx, manager, first.id, { decision: 'reject', note: 'Too much' }));
    const again = await askDiscount(cartId, 200, `discount:${randomUUID()}`);
    expect(again.status).toBe(200);
    const b = await again.json();
    expect(b.id).not.toBe(first.id);
    expect(b).toMatchObject({ status: 'pending', amountCents: 200 });
    const res = await (await import('@/app/api/v1/till/approvals/route')).GET(new Request(`http://till.test/api/v1/till/approvals?ids=${first.id}`, { headers: { 'X-Device-Key': deviceKey } }));
    const polled = (await res.json()).approvals[0];
    expect(polled).toMatchObject({ status: 'rejected', decisionNote: 'Too much' });
  });

  it('T-22: the asker’s own PIN on the till gets a plain reason', async () => {
    const r = await (await askDiscount(randomUUID(), 100, `discount:${randomUUID()}`)).json();
    const own = await post({ action: 'decide_on_till', approvalId: r.id, pin: cashier.pin, decision: 'approve' });
    expect(own.status).toBe(400);
    expect((await own.json()).error).toMatch(/Nobody approves their own request/);
  });
});

describe('QA loop 2026-12-03: refused till work and part payment', () => {
  it('T-4: a refused sale reaches the Managers and the Owner once, with the whole sale kept in the audit log', async () => {
    const op = sale({ sessionId: randomUUID() }); // a session the server doesn't have
    const r = await one(op);
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    await one(op); // sent again: still one notice per person
    const notes = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, op.id))));
    expect(notes.length).toBeGreaterThan(0);
    const managerNotes = notes.filter((n) => n.recipientStaffId === manager.staffId);
    expect(managerNotes).toHaveLength(1);
    expect(managerNotes[0].title).toContain(op.number);
    expect(managerNotes[0].body).toMatch(/Paid \$/);
    const audits = await withOrg((tx) => tx.select().from(auditEvents).where(and(eq(auditEvents.action, 'till.refused'), sql`json_unquote(json_extract(${auditEvents.after}, '$.op.id')) = ${op.id}`)));
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits[0].after)).not.toContain(cashier.token);
  });

  it('T-4: a refused cash movement is reported too; a refused session open is not', async () => {
    const move: TillOp = { kind: 'cash_move', id: randomUUID(), sessionId: randomUUID(), staffId: cashier.id, staffToken: cashier.token, at: now(), direction: 'in', amountCents: 500, note: 'Banking', offline: false };
    expect((await one(move)).ok).toBe(false);
    const open: TillOp = { kind: 'open_session', id: randomUUID(), staffId: cashier.id, staffToken: cashier.token, at: now(), floatCents: 0 };
    expect(await one(open)).toMatchObject({ ok: false, error: expect.stringMatching(/already has an open cash session/) });
    const [m] = await withOrg((tx) => tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, move.id))));
    const [o] = await withOrg((tx) => tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, open.id))));
    expect(m.n).toBeGreaterThan(0);
    expect(o.n).toBe(0);
  });

  it('T-8: an online part-paid sale needs a name or phone; offline it is kept and flagged', async () => {
    const part = { payments: [{ method: 'cash' as const, amountCents: 50, tenderedCents: 50 }] };
    const nameless = await one(sale(part));
    expect(nameless).toMatchObject({ ok: false, code: 'rejected' });
    expect(nameless.error).toMatch(/name or phone/);
    const named = sale({ ...part, customer: { phone: '+670 7700 0000' } });
    expect((await one(named)).ok).toBe(true);
    const offline = sale({ ...part, offline: true, staffToken: undefined });
    const r = await one(offline);
    expect(r.ok).toBe(true);
    const [o] = await withOrg((tx) => tx.select({ flags: orders.flags, paymentStatus: orders.paymentStatus }).from(orders).where(eq(orders.number, offline.number)));
    expect(o.flags).toContain('part_paid_no_customer');
    expect(o.paymentStatus).toBe('partially_paid');
  });
});
