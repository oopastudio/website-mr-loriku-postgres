import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { lots, stockItems } from '@/modules/inventory/schema';
import { applyMovement } from '@/modules/inventory/service';
import { locations } from '@/modules/platform/schema';
import { customerAccounts } from '@/modules/portal/schema';
import { cashSessions, orderLines, orders } from '@/modules/sales/schema';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { signStaffToken, STAFF_TOKEN_TTL_MS } from '@/modules/sales/staff-token';
import { variants } from '@/modules/catalogue/schema';
import { POST as approvalsPost } from '@/app/api/v1/till/approvals/route';
import { freshStaff, accountWithPhone, ORG, seededActor, uid } from './helpers';

// Round 2 till fixes of the 29 Nov 2026 role simulation (TEST-REPORT-2026-11-29.md): signed staff tokens (R2-H7),
// store credit tied to the customer's phone (R2-M3), parallel requests (R2-M4), expired lots (R2-M12),
// session numbers and $0 sales (R2-L8), and approval requests from roles that don't need one (round-1 Low).

let ctx: TillContext;
let deviceKey = '';
let seq = 0;
let sessionId = '';
let ownerId = 0;
let cashier = { id: 0, token: '' };
let item: { variantId: number; stockItemId: number; price: number; freshLot: number; oldLot: number };

const num = () => saleNumber(ctx.till.code, ++seq, new Date(), false);
const now = () => new Date().toISOString();
const sale = (o: Partial<Extract<TillOp, { kind: 'sale' }>> = {}): Extract<TillOp, { kind: 'sale' }> => ({
  kind: 'sale', id: randomUUID(), number: num(), sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(),
  lines: [{ variantId: item.variantId, quantity: 1, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0,
  payments: [{ method: 'cash', amountCents: item.price, tenderedCents: item.price }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];
const flagsOf = async (number: string) => (await withOrg((tx) => tx.select({ flags: orders.flags }).from(orders).where(eq(orders.number, number))))[0]?.flags ?? [];

beforeAll(async () => {
  const owner = await seededActor('owner');
  ownerId = owner.staffId;
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `R${uid().slice(0, 4).toUpperCase()}-01`, name: 'Till round 2 test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  deviceKey = token;
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = false;
  // A tracked item with 2 fresh units and 3 expired units at this shop (lots inserted directly: the expired one is in the past)
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(stockItems.tracked, true), sql`${variants.priceCents} > 500`)).limit(1));
  const [freshLot, oldLot] = await withOrg(async (tx) => {
    const [{ id: f }] = await tx.insert(lots).values({ organisationId: ORG, stockItemId: row.stockItemId, code: `R2F-${uid()}`, expiresOn: '2031-01-01' }).$returningId();
    const [{ id: o }] = await tx.insert(lots).values({ organisationId: ORG, stockItemId: row.stockItemId, code: `R2X-${uid()}`, expiresOn: '2020-01-01' }).$returningId();
    await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [
      { stockItemId: row.stockItemId, locationId, lotId: f, deltas: { available: 2 } },
      { stockItemId: row.stockItemId, locationId, lotId: o, deltas: { available: 3 } },
    ]);
    return [f, o];
  });
  item = { variantId: row.variantId, stockItemId: row.stockItemId, price: row.price!, freshLot, oldLot };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: now(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

describe('29 Nov round 2: till', () => {
  it('R2-L8: a cash session number is padded like CS-T2-261103-01', async () => {
    const [s] = await withOrg((tx) => tx.select({ number: cashSessions.number }).from(cashSessions).where(eq(cashSessions.clientId, sessionId)));
    expect(s.number).toMatch(/^CS-T\d+-\d{6}-\d{2}$/);
  });

  it('R2-H7: online work needs the token of the staff member it names', async () => {
    // No token, online: refused
    const bare = await one({ ...sale(), staffToken: undefined });
    expect(bare).toMatchObject({ ok: false, code: 'rejected' });
    expect(bare.error).toMatch(/PIN again/);
    // The cashier's token on a sale that names the Owner: refused
    const forged = await one(sale({ staffId: ownerId }));
    expect(forged).toMatchObject({ ok: false, code: 'rejected' });
    expect(forged.error).toMatch(/wasn’t signed/);
    // A token signed for another device: refused
    const other = await one(sale({ staffToken: signStaffToken({ organisationId: ctx.organisationId, deviceId: ctx.deviceId + 99999 }, cashier.id) }));
    expect(other.ok).toBe(false);
    // An expired token, online: refused
    const old = await one(sale({ staffToken: signStaffToken(ctx, cashier.id, Date.now() - STAFF_TOKEN_TTL_MS - 60_000) }));
    expect(old.ok).toBe(false);
    expect(old.error).toMatch(/ran out/);
    // With the right token: recorded, not flagged
    const good = sale();
    expect((await one(good)).ok).toBe(true);
    expect(await flagsOf(good.number)).not.toContain('staff_unverified');
  });

  it('R2-H7: work done after an offline unlock is accepted and flagged staff unverified', async () => {
    const off = sale({ staffToken: undefined, offline: true });
    expect((await one(off)).ok).toBe(true);
    expect(await flagsOf(off.number)).toContain('staff_unverified');
    // A bad token is refused offline too
    const forged = await one(sale({ staffId: ownerId, offline: true }));
    expect(forged.ok).toBe(false);
  });

  it('R2-M12: picking skips expired lots; only expired stock left is refused online, taken and flagged offline', async () => {
    // Sales above took 2 units (one online, one offline): both from the fresh lot, none from the expired one
    const lines = await withOrg((tx) => tx.select({ lots: orderLines.lots }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(eq(orders.tillId, ctx.till.id)));
    const used = lines.flatMap((l) => l.lots ?? []);
    expect(used.length).toBeGreaterThan(0);
    expect(used.every((u) => u.lotId === item.freshLot)).toBe(true);
    const refused = await one(sale());
    expect(refused).toMatchObject({ ok: false, code: 'rejected' });
    expect(refused.error).toMatch(/past its expiry date/);
    const off = sale({ offline: true });
    expect((await one(off)).ok).toBe(true);
    expect(await flagsOf(off.number)).toContain('expired_stock');
    const [line] = await withOrg((tx) => tx.select({ lots: orderLines.lots }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(eq(orders.number, off.number)));
    expect(line.lots).toEqual([{ lotId: item.oldLot, quantity: 1 }]);
  });

  it('R2-L8: a $0 sale is flagged', async () => {
    const owner = await seededActor('owner');
    const free = sale({ staffId: owner.staffId, staffToken: signStaffToken(ctx, owner.staffId), lines: [{ variantId: null, title: 'Free sample', quantity: 1, unitPriceCents: 0, discountCents: 0 }], payments: [] });
    const r = await one(free);
    expect(r.ok).toBe(true);
    expect(await flagsOf(free.number)).toContain('zero_total');
  });

  it('R2-M3: store credit needs the phone on the account, and the refusal never shows a balance', async () => {
    const acct = await accountWithPhone(); // an account with a phone, made if the database has none
    const original = acct.storeCreditCents;
    await withOrg((tx) => tx.update(customerAccounts).set({ storeCreditCents: 123456 }).where(eq(customerAccounts.id, acct.id)));
    const custom = { lines: [{ variantId: null, title: 'Alteration', quantity: 1, unitPriceCents: 500, discountCents: 0 }] };
    const owner = await seededActor('owner');
    const asOwner = { staffId: owner.staffId, staffToken: signStaffToken(ctx, owner.staffId) };
    try {
      const noPhone = await one(sale({ ...asOwner, ...custom, accountId: acct.id, payments: [{ method: 'store_credit', amountCents: 500 }] }));
      expect(noPhone.ok).toBe(false);
      const wrong = await one(sale({ ...asOwner, ...custom, accountId: acct.id, customer: { phone: '+67077000000' === acct.phone ? '+67077000001' : '+67077000000' }, payments: [{ method: 'store_credit', amountCents: 500 }] }));
      expect(wrong.ok).toBe(false);
      expect(wrong.error).toMatch(/phone number as it is on their account/);
      expect(wrong.error).not.toMatch(/1,?234|\$/);
      const right = await one(sale({ ...asOwner, ...custom, accountId: acct.id, customer: { phone: acct.phone! }, payments: [{ method: 'store_credit', amountCents: 500 }] }));
      expect(right.ok).toBe(true);
    } finally {
      await withOrg((tx) => tx.update(customerAccounts).set({ storeCreditCents: original }).where(eq(customerAccounts.id, acct.id)));
    }
  });

  it('R2-M4: parallel requests from one device all succeed', async () => {
    const all = await Promise.all([resolveTill(deviceKey), resolveTill(deviceKey), syncOps(ctx, [sale({ offline: true })]), syncOps(ctx, [sale({ offline: true })]), resolveTill(deviceKey)]);
    expect(all.every(Boolean)).toBe(true);
  });

  it('round-1 Low and R2-H7: the till approval API refuses roles that need no approval, and requests without the requester’s token', async () => {
    const ask = (body: Record<string, unknown>) => approvalsPost(new Request('http://till.test/api/v1/till/approvals', { method: 'POST', headers: { 'X-Device-Key': deviceKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    const base = { action: 'request', type: 'cash_movement', refType: 'cash_movement', amountCents: 500, details: { direction: 'in' }, reason: 'Banking', sessionId };
    const owner = await ask({ ...base, staffId: ownerId, staffToken: signStaffToken(ctx, ownerId), refId: randomUUID(), clientId: `${randomUUID()}:cash_movement` });
    expect(owner.status).toBe(400);
    expect((await owner.json()).error).toMatch(/doesn’t need an approval/);
    const noToken = await ask({ ...base, staffId: cashier.id, refId: randomUUID(), clientId: `${randomUUID()}:cash_movement` });
    expect(noToken.status).toBe(400);
    const id = randomUUID();
    const okAsk = await ask({ ...base, staffId: cashier.id, staffToken: cashier.token, refId: id, clientId: `${id}:cash_movement` });
    expect(okAsk.status).toBe(200);
  });
});

// Keep the till tidy for other suites
describe('cleanup', () => {
  it('closes the test session', async () => {
    await withOrg((tx) => tx.update(cashSessions).set({ status: 'closed', closedAt: new Date() }).where(and(eq(cashSessions.tillId, ctx.till.id), eq(cashSessions.status, 'open'))));
  });
});
