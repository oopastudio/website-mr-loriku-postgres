import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { approvalRequests } from '@/modules/approvals/schema';
import { decideRequest, requestApproval, sweepApprovals } from '@/modules/approvals/service';
import { registerDevice } from '@/modules/identity/admin';
import { ledgerEntries, lotLevels, stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { locations } from '@/modules/platform/schema';
import { cashSessions, orderLines, orders, payments } from '@/modules/sales/schema';
import { canCompleteReturn, completeReturn, createReturn } from '@/modules/orders/returns';
import { returnLines } from '@/modules/orders/schema';
import { journal } from '@/modules/finance/journal';
import { resolveTill, saleNumber, syncOps as rawSync, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { signStaffToken } from '@/modules/sales/staff-token';
import { variants } from '@/modules/catalogue/schema';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// M3 acceptance (brief A5): a 24-hour offline simulation syncs with no duplicates; approval rules are enforced.

let ctx: TillContext;
// Ops carry the staff token from the online PIN unlock (29 Nov test, R2-H7). The test cashier's comes from
// unlockWithPin; the seeded Owner and Manager have no known PIN, so theirs are signed directly.
const tokens = new Map<number, string>();
const withToken = (o: TillOp): TillOp => (o.staffToken ? o : ({ ...o, staffToken: tokens.get(o.staffId) ?? signStaffToken(ctx, o.staffId) } as TillOp));
const syncOps = (c: TillContext, ops: TillOp[]) => rawSync(c, ops.map(withToken));
let seq = 0;
let item: { variantId: number; stockItemId: number; price: number };
let ids: { owner: number; manager: number; cashier: number; cashierPin: string };

const num = (training = false) => saleNumber(ctx.till.code, ++seq, new Date(), training);
const iso = (d: Date) => d.toISOString();

beforeAll(async () => {
  const owner = await seededActor('owner');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'Till test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  expect(ctx.till.code).toMatch(/-T\d+$/);
  // A priced, tracked item with 1,000 in stock at the test shop
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(stockItems.tracked, true), sql`${variants.priceCents} > 500`)).limit(1));
  item = { variantId: row.variantId, stockItemId: row.stockItemId, price: row.price! };
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: item.stockItemId, code: `T-${uid()}`, expiresOn: '2031-01-01' });
    await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: item.stockItemId, locationId, lotId: lot.id, deltas: { available: 1000 } }]);
  });
  const cashier = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, cashier.pin);
  if (unlocked.ok) tokens.set(cashier.staff.id, unlocked.token);
  ids = { owner: owner.staffId, manager: (await seededActor('manager')).staffId, cashier: cashier.staff.id, cashierPin: cashier.pin };
});

// Each test starts with no open session on the till (one open session per till is the rule)
beforeEach(async () => {
  if (ctx) await withOrg((tx) => tx.update(cashSessions).set({ status: 'closed', closedAt: new Date() }).where(and(eq(cashSessions.tillId, ctx.till.id), eq(cashSessions.status, 'open'))));
});

const ok = async (ops: TillOp[]) => {
  const r = await syncOps(ctx, ops);
  for (const x of r) if (!x.ok) throw new Error(`${x.code}: ${x.error}`);
  return r;
};
const open = (staffId: number, at = new Date(), training = false): TillOp => ({ kind: 'open_session', id: randomUUID(), staffId, at: iso(at), floatCents: 10000, training });
const sale = (sessionId: string, staffId: number, o: Partial<Extract<TillOp, { kind: 'sale' }>> = {}): Extract<TillOp, { kind: 'sale' }> => ({
  kind: 'sale', id: randomUUID(), number: num(o.training), sessionId, staffId, at: iso(new Date()), lines: [{ variantId: item.variantId, quantity: 2, unitPriceCents: item.price, discountCents: 0 }],
  cartDiscountCents: 0, payments: [{ method: 'cash', amountCents: item.price * 2, tenderedCents: item.price * 2 }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const available = () => withOrg(async (tx) => (await tx.select({ n: sql<number>`coalesce(sum(available), 0)`.mapWith(Number) }).from(lotLevels).where(and(eq(lotLevels.stockItemId, item.stockItemId), eq(lotLevels.locationId, ctx.till.locationId))))[0].n);

describe('till basics', () => {
  it('unlocks with a PIN and refuses a wrong one', async () => {
    const r = await unlockWithPin(ctx, ids.cashierPin);
    expect(r).toMatchObject({ ok: true, staff: { id: ids.cashier } });
    if (r.ok) expect(r.permissions['discount.apply']).toBe('approval');
    expect((await unlockWithPin(ctx, ids.cashierPin === '9999' ? '9998' : '9999')).ok).toBe(false);
  });

  it('a sale posts the order, payment and stock once, however often it is sent', async () => {
    const o = open(ids.cashier);
    await ok([o]);
    const before = await available();
    const s = sale(o.id, ids.cashier);
    await ok([s]);
    await ok([s]); // replay
    const rows = await withOrg((tx) => tx.select().from(orders).where(eq(orders.clientId, s.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ number: s.number, totalCents: item.price * 2, paymentStatus: 'paid', status: 'completed' });
    expect(await available()).toBe(before - 2);
    // Handed over at the counter, so it can be returned later
    const lines = await withOrg((tx) => tx.select({ quantity: orderLines.quantity, fulfilled: orderLines.fulfilled }).from(orderLines).where(eq(orderLines.orderId, rows[0].id)));
    expect(lines.every((l) => l.fulfilled === l.quantity)).toBe(true);
    const close: TillOp = { kind: 'close_session', id: randomUUID(), sessionId: o.id, staffId: ids.cashier, at: iso(new Date()), countedCents: 10000 + item.price * 2 };
    const [r] = await ok([close]);
    expect(r.result).toMatchObject({ expectedCents: 10000 + item.price * 2, discrepancyCents: 0 });
  });

  it('a short count needs a note, and the shortfall is recorded', async () => {
    const o = open(ids.cashier);
    await ok([o, sale(o.id, ids.cashier)]);
    const close = { kind: 'close_session' as const, id: randomUUID(), sessionId: o.id, staffId: ids.cashier, at: iso(new Date()), countedCents: 10000 };
    const [bad] = await syncOps(ctx, [close]);
    expect(bad).toMatchObject({ ok: false, code: 'rejected' });
    const [good] = await ok([{ ...close, id: randomUUID(), note: 'Gave wrong change' }]);
    expect(good.result).toMatchObject({ discrepancyCents: -item.price * 2 });
  });

  it('split tenders; wallets are refused offline', async () => {
    const o = open(ids.owner);
    await ok([o]);
    const total = item.price * 2;
    const split = sale(o.id, ids.owner, { payments: [{ method: 'cash', amountCents: 500, tenderedCents: 1000 }, { method: 'bank_transfer', amountCents: total - 500, reference: 'BNCTL-123', confirmed: true /* (Han, 3 Dec 2026: the cashier confirms it arrived) */ }] });
    await ok([split]);
    const p = await withOrg((tx) => tx.select().from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).where(eq(orders.clientId, split.id)));
    expect(p.map((x) => x.payments.amountCents).sort((a, b) => a - b)).toEqual([500, total - 500].sort((a, b) => a - b));
    const [w] = await syncOps(ctx, [sale(o.id, ids.owner, { offline: true, payments: [{ method: 'wallet', amountCents: total }] })]);
    expect(w).toMatchObject({ ok: false, code: 'rejected' });
    await ok([{ kind: 'close_session', id: randomUUID(), sessionId: o.id, staffId: ids.owner, at: iso(new Date()), countedCents: 10500 }]);
  });
});

describe('approval rules', () => {
  it('a Cashier’s discount is refused without an approval', async () => {
    const o = open(ids.cashier);
    await ok([o]);
    const [r] = await syncOps(ctx, [sale(o.id, ids.cashier, { cartDiscountCents: 100, payments: [{ method: 'cash', amountCents: item.price * 2 - 100 }] })]);
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
  });

  it('approved discount: single use, for that cart, up to the amount approved', async () => {
    const cashier = await withOrg(async (tx) => (await import('@/modules/identity/service')).loadActor(tx, { id: ids.cashier, name: 'c', organisationId: ORG }));
    const manager = await seededActor('manager');
    const o = open(ids.cashier);
    await ok([o]);
    const cart = sale(o.id, ids.cashier, { cartDiscountCents: 300, payments: [{ method: 'cash', amountCents: item.price * 2 - 300 }] });
    const req = await withOrg((tx) => requestApproval(tx, cashier, { type: 'discount', refType: 'cart', refId: cart.id, amountCents: 300, details: {}, reason: 'Loyal customer', locationId: ctx.till.locationId, tillId: ctx.till.id }));
    // Nobody approves their own request; a Cashier can't approve at all
    await expect(withOrg((tx) => decideRequest(tx, cashier, req.id, { decision: 'approve' }))).rejects.toThrow();
    const decided = await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve', approvedAmountCents: 200, note: 'Max $2' }));
    expect(decided.status).toBe('approved_with_changes');
    // More than approved: refused
    const [tooMuch] = await syncOps(ctx, [{ ...cart, approvals: [{ type: 'discount', id: req.id }] }]);
    expect(tooMuch).toMatchObject({ ok: false, code: 'rejected' });
    // Another cart: refused
    const other = sale(o.id, ids.cashier, { cartDiscountCents: 200, payments: [{ method: 'cash', amountCents: item.price * 2 - 200 }], approvals: [{ type: 'discount', id: req.id }] });
    const [wrongCart] = await syncOps(ctx, [other]);
    expect(wrongCart).toMatchObject({ ok: false, code: 'rejected' });
    // This cart at the approved amount: accepted, then the approval is spent
    const fixed = { ...cart, cartDiscountCents: 200, payments: [{ method: 'cash' as const, amountCents: item.price * 2 - 200 }], approvals: [{ type: 'discount' as const, id: req.id }] };
    await ok([fixed]);
    const [again] = await syncOps(ctx, [{ ...fixed, id: randomUUID(), number: num() }]);
    expect(again).toMatchObject({ ok: false, code: 'rejected' });
    expect((await withOrg((tx) => tx.select().from(approvalRequests).where(eq(approvalRequests.id, req.id))))[0].status).toBe('completed');
  });

  it('an expired approval is refused', async () => {
    const cashier = await withOrg(async (tx) => (await import('@/modules/identity/service')).loadActor(tx, { id: ids.cashier, name: 'c', organisationId: ORG }));
    const o = open(ids.cashier);
    await ok([o]);
    const cart = sale(o.id, ids.cashier, { cartDiscountCents: 50, payments: [{ method: 'cash', amountCents: item.price * 2 - 50 }] });
    const req = await withOrg((tx) => requestApproval(tx, cashier, { type: 'discount', refType: 'cart', refId: cart.id, amountCents: 50, details: {}, reason: 'Bulk purchase', locationId: ctx.till.locationId, tillId: ctx.till.id }));
    await withOrg((tx) => decideRequest(tx, { ...cashier, staffId: ids.manager, grants: [{ role: 'manager', permission: 'discount.apply', effect: 'allow', rule: null, locationId: null }], roles: [{ role: 'manager', locationId: null }] }, req.id, { decision: 'approve' }));
    await withOrg((tx) => tx.update(approvalRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(approvalRequests.id, req.id)));
    const [r] = await syncOps(ctx, [{ ...cart, approvals: [{ type: 'discount', id: req.id }] }]);
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/expired/);
  });

  it('a Manager’s PIN approval made on the offline till is recorded as an approval', async () => {
    const o = open(ids.cashier);
    await ok([o]);
    const s = sale(o.id, ids.cashier, { offline: true, cartDiscountCents: 100, payments: [{ method: 'cash', amountCents: item.price * 2 - 100 }], offlineApprovals: [{ type: 'discount', approverStaffId: ids.manager, decidedAt: iso(new Date()), reason: 'Loyal customer' }] });
    await ok([s]);
    const [req] = await withOrg((tx) => tx.select().from(approvalRequests).where(and(eq(approvalRequests.refId, s.id), eq(approvalRequests.type, 'discount'))));
    expect(req).toMatchObject({ status: 'completed', decidedBy: ids.manager, decidedOnTill: true, requestedBy: ids.cashier });
    // A Cashier can't be the offline approver
    const bad = sale(o.id, ids.cashier, { offline: true, cartDiscountCents: 100, payments: [{ method: 'cash', amountCents: item.price * 2 - 100 }], offlineApprovals: [{ type: 'discount', approverStaffId: ids.cashier, decidedAt: iso(new Date()), reason: 'Loyal customer' }] });
    const [r] = await syncOps(ctx, [bad]);
    expect(r.ok).toBe(false);
  });

  it('cash can’t be taken out offline; a Cashier’s cash-out needs approval', async () => {
    const o = open(ids.cashier);
    await ok([o]);
    const [off] = await syncOps(ctx, [{ kind: 'cash_move', id: randomUUID(), sessionId: o.id, staffId: ids.owner, at: iso(new Date()), direction: 'out', amountCents: 500, note: 'banking', offline: true }]);
    expect(off).toMatchObject({ ok: false, code: 'rejected' });
    const [noApproval] = await syncOps(ctx, [{ kind: 'cash_move', id: randomUUID(), sessionId: o.id, staffId: ids.cashier, at: iso(new Date()), direction: 'out', amountCents: 500, note: 'banking', offline: false }]);
    expect(noApproval).toMatchObject({ ok: false, code: 'rejected' });
    await ok([{ kind: 'cash_move', id: randomUUID(), sessionId: o.id, staffId: ids.owner, at: iso(new Date()), direction: 'in', amountCents: 2000, note: 'float top-up', offline: false }]);
  });

  it('voiding: a Cashier needs approval; a Manager’s void restocks and refunds', async () => {
    const o = open(ids.manager);
    await ok([o]);
    const s = sale(o.id, ids.manager);
    await ok([s]);
    const before = await available();
    const [cashierVoid] = await syncOps(ctx, [{ kind: 'void', id: randomUUID(), orderId: s.id, sessionId: o.id, staffId: ids.cashier, at: iso(new Date()), reason: 'test' }]);
    expect(cashierVoid.ok).toBe(false);
    await ok([{ kind: 'void', id: randomUUID(), orderId: s.id, sessionId: o.id, staffId: ids.manager, at: iso(new Date()), reason: 'Wrong items' }]);
    expect(await available()).toBe(before + 2);
    const [order] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.clientId, s.id)));
    expect(order).toMatchObject({ status: 'cancelled', paymentStatus: 'refunded' });
  });

  it('no double refunds: a voided sale can’t be returned, a returned sale can’t be voided; cash refunds come out of the drawer', async () => {
    const manager = await seededActor('manager');
    const cashier = await withOrg(async (tx) => (await import('@/modules/identity/service')).loadActor(tx, { id: ids.cashier, name: 'c', organisationId: ORG }));
    const o = open(ids.manager);
    await ok([o]);
    const [session] = await withOrg((tx) => tx.select().from(cashSessions).where(eq(cashSessions.clientId, o.id)));
    const orderOf = async (clientId: string) => (await withOrg((tx) => tx.select().from(orders).where(eq(orders.clientId, clientId))))[0];
    const lineOf = async (orderId: number) => (await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, orderId))))[0];
    // Voided, then a return: refused
    const voided = sale(o.id, ids.manager);
    await ok([voided, { kind: 'void', id: randomUUID(), orderId: voided.id, sessionId: o.id, staffId: ids.manager, at: iso(new Date()), reason: 'Wrong items' }]);
    const v = await orderOf(voided.id);
    await expect(createReturn({ staff: manager, source: 'till' }, { orderId: v.id, lines: [{ orderLineId: (await lineOf(v.id)).id, quantity: 1, reason: 'wrong_size' }], refundTo: 'original' })).rejects.toThrow(/voided/);
    // Returned, then a void: refused. The Cashier's return needs an approval for at least its value.
    const s = sale(o.id, ids.manager);
    await ok([s]);
    const so = await orderOf(s.id);
    const line = { orderLineId: (await lineOf(so.id)).id, quantity: 1, reason: 'wrong_size' as const };
    const req = await withOrg((tx) => requestApproval(tx, cashier, { type: 'return', refType: 'order', refId: String(so.id), amountCents: item.price - 1, details: {}, reason: 'Wrong size', locationId: ctx.till.locationId }));
    await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve' }));
    await expect(createReturn({ staff: cashier, source: 'till' }, { orderId: so.id, lines: [line], refundTo: 'original', approvalId: req.id })).rejects.toThrow();
    const r = await createReturn({ staff: manager, source: 'till' }, { orderId: so.id, lines: [line], refundTo: 'original' });
    expect(canCompleteReturn(cashier)).toBe(true);
    const [rl] = await withOrg((tx) => tx.select().from(returnLines).where(eq(returnLines.returnId, r.id)));
    await completeReturn(cashier, r.id, { dispositions: [{ returnLineId: rl.id, disposition: 'restocked' }] });
    const [refund] = await withOrg((tx) => tx.select().from(payments).where(and(eq(payments.orderId, so.id), eq(payments.kind, 'refund'))));
    expect(refund).toMatchObject({ amountCents: -item.price, cashSessionId: session.id });
    const [late] = await syncOps(ctx, [{ kind: 'void', id: randomUUID(), orderId: s.id, sessionId: o.id, staffId: ids.manager, at: iso(new Date()), reason: 'test' }]);
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error).toMatch(/on a return/);
    // The journal: the void nets to nothing and the return takes the sale back, so nothing is left owing
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dili' });
    const [loc] = await withOrg((tx) => tx.select({ code: locations.code }).from(locations).where(eq(locations.id, ctx.till.locationId)));
    const lines = (await withOrg((tx) => journal(tx, day, day))).filter((l) => l.reference === `TILL-${loc.code}-${day}` || l.reference === r.number);
    const sum = (account: string) => lines.filter((l) => l.account === account).reduce((n, l) => n + l.debit - l.credit, 0);
    expect(sum('receivables')).toBe(0);
    expect(lines.filter((l) => l.reference === r.number && l.account === 'sales').reduce((n, l) => n + l.debit, 0)).toBeGreaterThan(0);
  });

  it('a Cashier’s void goes through with an approval tied to the shift', async () => {
    const cashier = await withOrg(async (tx) => (await import('@/modules/identity/service')).loadActor(tx, { id: ids.cashier, name: 'c', organisationId: ORG }));
    const manager = await seededActor('manager');
    const o = open(ids.cashier);
    await ok([o]);
    const s = sale(o.id, ids.cashier);
    await ok([s]);
    const [session] = await withOrg((tx) => tx.select().from(cashSessions).where(eq(cashSessions.clientId, o.id)));
    const req = await withOrg((tx) => requestApproval(tx, cashier, { type: 'void', refType: 'order', refId: s.id, amountCents: item.price * 2, details: {}, reason: 'Wrong items', locationId: ctx.till.locationId, tillId: ctx.till.id, cashSessionId: session.id }));
    await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve' }));
    await ok([{ kind: 'void', id: randomUUID(), orderId: s.id, sessionId: o.id, staffId: ids.cashier, at: iso(new Date()), reason: 'Wrong items', approvalId: req.id }]);
    const [order] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.clientId, s.id)));
    expect(order.status).toBe('cancelled');
  });

  it('training sales touch no stock and no real session', async () => {
    const o = open(ids.cashier, new Date(), true);
    await ok([o]);
    const before = await available();
    await ok([sale(o.id, ids.cashier, { training: true })]);
    expect(await available()).toBe(before);
  });

  it('unanswered requests are escalated to the Owner', async () => {
    const cashier = await withOrg(async (tx) => (await import('@/modules/identity/service')).loadActor(tx, { id: ids.cashier, name: 'c', organisationId: ORG }));
    const req = await withOrg((tx) => requestApproval(tx, cashier, { type: 'discount', refType: 'cart', refId: randomUUID(), amountCents: 10, details: {}, reason: 'Other', locationId: ctx.till.locationId }));
    await withOrg((tx) => tx.update(approvalRequests).set({ createdAt: new Date(Date.now() - 11 * 60_000) }).where(eq(approvalRequests.id, req.id)));
    await sweepApprovals(ORG);
    const [after] = await withOrg((tx) => tx.select().from(approvalRequests).where(eq(approvalRequests.id, req.id)));
    expect(after.escalatedAt).not.toBeNull();
  });
});

describe('24 hours offline, then sync', () => {
  it('a day of queued work syncs with no duplicates, whatever order the retries come in', async () => {
    const start = new Date(Date.now() - 24 * 3600_000);
    const at = (min: number) => new Date(start.getTime() + min * 60_000);
    const ops: TillOp[] = [];
    let soldQty = 0;
    let cashTaken = 0;
    // Two shifts, 120 sales, split tenders, discounts approved on the till by a Manager, cash in
    for (const [shiftStart, staffId] of [[0, ids.cashier], [12 * 60, ids.owner]] as const) {
      const o = { ...open(staffId, at(shiftStart)) };
      ops.push(o);
      for (let i = 0; i < 60; i++) {
        const q = 1 + (i % 3);
        const disc = i % 10 === 0 ? 100 : 0;
        const total = item.price * q - disc;
        const cash = i % 4 === 0 ? Math.floor(total / 2) : i % 4 === 1 ? 0 : total;
        const pays = [cash > 0 && { method: 'cash' as const, amountCents: cash }, total - cash > 0 && { method: 'bank_transfer' as const, amountCents: total - cash, reference: `REF${i}` }].filter(Boolean) as { method: 'cash' | 'bank_transfer'; amountCents: number }[];
        ops.push(sale(o.id, staffId, {
          at: iso(at(shiftStart + 5 + i * 10)), offline: true, lines: [{ variantId: item.variantId, quantity: q, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: disc, payments: pays,
          offlineApprovals: disc && staffId === ids.cashier ? [{ type: 'discount', approverStaffId: ids.manager, decidedAt: iso(at(shiftStart + 5 + i * 10)), reason: 'Bulk purchase' }] : [],
        }));
        soldQty += q;
        cashTaken += cash;
      }
      ops.push({ kind: 'cash_move', id: randomUUID(), sessionId: o.id, staffId: ids.owner, at: iso(at(shiftStart + 650)), direction: 'in', amountCents: 1000, note: 'float top-up', offline: true });
      ops.push({ kind: 'close_session', id: randomUUID(), sessionId: o.id, staffId, at: iso(at(shiftStart + 700)), countedCents: 0, note: 'counted at close' });
    }
    const before = await available();
    const ledgerBefore = await withOrg(async (tx) => (await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(ledgerEntries).where(and(eq(ledgerEntries.stockItemId, item.stockItemId), eq(ledgerEntries.reason, 'sale'))))[0].n);

    // Flaky connection: chunks sent, some twice, then the whole queue again
    const chunks = [ops.slice(0, 40), ops.slice(30, 90), ops.slice(90), ops.slice(60, 100)];
    for (const c of chunks) await ok(c);
    await ok(ops);

    const saleIds = ops.filter((o) => o.kind === 'sale').map((o) => o.id);
    const synced = await withOrg((tx) => tx.select({ id: orders.id, number: orders.number }).from(orders).where(inArray(orders.clientId, saleIds)));
    expect(synced).toHaveLength(120);
    expect(new Set(synced.map((s) => s.number)).size).toBe(120);
    expect(await available()).toBe(before - soldQty);
    const ledgerAfter = await withOrg(async (tx) => (await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(ledgerEntries).where(and(eq(ledgerEntries.stockItemId, item.stockItemId), eq(ledgerEntries.reason, 'sale'))))[0].n);
    expect(ledgerAfter - ledgerBefore).toBe(120);
    const sessionIds = ops.filter((o) => o.kind === 'open_session').map((o) => o.id);
    const sessions = await withOrg((tx) => tx.select().from(cashSessions).where(inArray(cashSessions.clientId, sessionIds)));
    expect(sessions.every((s) => s.status === 'closed')).toBe(true);
    // Expected cash = floats + cash taken + cash in
    expect(sessions.reduce((n, s) => n + (s.expectedCents ?? 0), 0)).toBe(2 * 10000 + cashTaken + 2 * 1000);
    const approved = await withOrg((tx) => tx.select().from(approvalRequests).where(and(inArray(approvalRequests.refId, saleIds), eq(approvalRequests.status, 'completed'))));
    expect(approved).toHaveLength(6);
  });
});
