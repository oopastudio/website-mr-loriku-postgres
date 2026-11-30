import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { applyMovement, createCount, createLot, decideCount, setCountLine, submitCount } from '@/modules/inventory/service';
import { needsApproval } from '@/modules/orders/quotes';
import { locations } from '@/modules/platform/schema';
import { cashSessions } from '@/modules/sales/schema';
import { customerAccounts } from '@/modules/portal/schema';
import { resolveTill, saleNumber, syncOps as rawSync, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { signStaffToken } from '@/modules/sales/staff-token';
import { variants } from '@/modules/catalogue/schema';
import { freshStaff, accountWithPhone, ORG, seededActor, uid } from './helpers';

// Regression tests for the high-severity findings of the 29 Nov 2026 role simulation (TEST-REPORT-2026-11-29.md)

let ctx: TillContext;
// Ops carry the staff token from the online PIN unlock (29 Nov test, R2-H7). The test cashier's comes from
// unlockWithPin; the seeded Owner and Manager have no known PIN, so theirs are signed directly.
const tokens = new Map<number, string>();
const withToken = (o: TillOp): TillOp => (o.staffToken ? o : ({ ...o, staffToken: tokens.get(o.staffId) ?? signStaffToken(ctx, o.staffId) } as TillOp));
const syncOps = (c: TillContext, ops: TillOp[]) => rawSync(c, ops.map(withToken));
let seq = 0;
let item: { variantId: number; stockItemId: number; price: number; lotId: number };
let cashier = 0;

const num = () => saleNumber(ctx.till.code, ++seq, new Date(), false);
const available = () => withOrg(async (tx) => Number((await tx.select({ n: stockLevels.available }).from(stockLevels)
  .where(and(eq(stockLevels.stockItemId, item.stockItemId), eq(stockLevels.locationId, ctx.till.locationId))))[0]?.n ?? 0));

beforeAll(async () => {
  const owner = await seededActor('owner');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `H${uid().slice(0, 4).toUpperCase()}-01`, name: 'High fixes test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = false;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(stockItems.tracked, true), sql`${variants.priceCents} > 500`)).limit(1));
  const lot = await withOrg(async (tx) => {
    const l = await createLot(tx, owner, { stockItemId: row.stockItemId, code: `H-${uid()}`, expiresOn: '2031-01-01' });
    await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: row.stockItemId, locationId, lotId: l.id, deltas: { available: 5 } }]);
    return l;
  });
  item = { variantId: row.variantId, stockItemId: row.stockItemId, price: row.price!, lotId: lot.id };
  const fresh = await freshStaff(owner, 'cashier');
  cashier = fresh.staff.id;
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  if (unlocked.ok) tokens.set(cashier, unlocked.token);
  const open: TillOp = { kind: 'open_session', id: randomUUID(), staffId: cashier, at: new Date().toISOString(), floatCents: 10000, training: false };
  const [r] = await syncOps(ctx, [open]);
  expect(r.ok).toBe(true);
  ctx = { ...ctx, sessionId: open.id } as TillContext & { sessionId: string };
});

const sale = (quantity: number, payments: Extract<TillOp, { kind: 'sale' }>['payments'], o: Partial<Extract<TillOp, { kind: 'sale' }>> = {}): Extract<TillOp, { kind: 'sale' }> => ({
  kind: 'sale', id: randomUUID(), number: num(), sessionId: (ctx as TillContext & { sessionId: string }).sessionId, staffId: cashier, at: new Date().toISOString(),
  lines: [{ variantId: item.variantId, quantity, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0, payments, training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const cash = (cents: number) => [{ method: 'cash' as const, amountCents: cents, tenderedCents: cents }];

describe('29 Nov high-severity fixes', () => {
  it('H2: store credit is refused without a customer account, and offline', async () => {
    const [r] = await syncOps(ctx, [sale(1, [{ method: 'store_credit', amountCents: item.price }])]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/customer’s account/);
    const [off] = await syncOps(ctx, [sale(1, [{ method: 'store_credit', amountCents: item.price }], { offline: true })]);
    expect(off.ok).toBe(false);
    expect(await available()).toBe(5);
  });

  it('H3: an online sale can’t take more than the shelf has', async () => {
    const [r] = await syncOps(ctx, [sale(6, cash(item.price * 6))]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/only 5 in stock/);
    expect(await available()).toBe(5);
  });

  it('H7: approving a count keeps sales made after it was submitted', async () => {
    const owner = await seededActor('owner');
    const manager = await seededActor('manager');
    const c = await createCount(owner, ctx.till.locationId, 'H7');
    await setCountLine(owner, c.id, { stockItemId: item.stockItemId, lotId: item.lotId, counted: 3 }); // system expects 5
    await submitCount(owner, c.id);
    const [s] = await syncOps(ctx, [sale(1, cash(item.price))]); // a sale after submission: 4 left
    expect(s.ok).toBe(true);
    await decideCount(manager, c.id, 'approve');
    expect(await available()).toBe(2); // 4 + (3 - 5); the old rule would have overwritten it to 3
  });

  it('H9: free-text quote lines need approval for someone without sale.custom_item', async () => {
    const sales = await seededActor('cashier');
    const owner = await seededActor('owner');
    expect(needsApproval(sales, { discount: 0, below: 0, customLines: 1 })).toBe(true);
    expect(needsApproval(sales, { discount: 0, below: 0, customLines: 0 })).toBe(false);
    expect(needsApproval(owner, { discount: 0, below: 0, customLines: 1 })).toBe(false);
  });
});

describe('29 Nov round-2 till fixes', () => {
  const refused = async (op: TillOp, re: RegExp) => { const [r] = await syncOps(ctx, [op]); expect(r.ok).toBe(false); expect(r.code).toBe('rejected'); if (!r.ok) expect(r.error).toMatch(re); };

  it('R2-H7: an offline PIN approval is refused on a sale made online', async () => {
    const manager = await seededActor('manager');
    const s = sale(1, cash(item.price - 100), { cartDiscountCents: 100, offlineApprovals: [{ type: 'discount', approverStaffId: manager.staffId, decidedAt: new Date().toISOString(), reason: 'Loyal customer' }] });
    await refused(s, /offline till/);
  });

  it('R2-H8: a sale needs a payment', async () => {
    await refused(sale(1, []), /Take a payment/);
  });

  it('R2-M5: a sale dated in the future is refused', async () => {
    await refused(sale(1, cash(item.price), { at: '2031-06-01T00:00:00.000Z' }), /future/);
  });

  it('R2-H2: voiding a store-credit sale gives the credit back', async () => {
    const owner = await seededActor('owner');
    const acct = await accountWithPhone(); // an account with a phone, made if the database has none
    const original = acct.storeCreditCents;
    await withOrg((tx) => tx.update(customerAccounts).set({ storeCreditCents: item.price }).where(eq(customerAccounts.id, acct.id)));
    try {
      const s = sale(1, [{ method: 'store_credit', amountCents: item.price }], { accountId: acct.id, customer: { phone: acct.phone! } }); // R2-M3: the account's phone
      const [r] = await syncOps(ctx, [s]);
      expect(r.ok).toBe(true);
      const balance = async () => (await withOrg((tx) => tx.select().from(customerAccounts).where(eq(customerAccounts.id, acct.id))))[0].storeCreditCents;
      expect(await balance()).toBe(0);
      const [v] = await syncOps(ctx, [{ kind: 'void', id: randomUUID(), orderId: s.id, sessionId: (ctx as TillContext & { sessionId: string }).sessionId, staffId: owner.staffId, at: new Date().toISOString(), reason: 'test' }]);
      expect(v.ok).toBe(true);
      expect(await balance()).toBe(item.price);
    } finally {
      await withOrg((tx) => tx.update(customerAccounts).set({ storeCreditCents: original }).where(eq(customerAccounts.id, acct.id)));
    }
  });
});

// Keep the till tidy for other suites
describe('cleanup', () => {
  it('closes the test session', async () => {
    await withOrg((tx) => tx.update(cashSessions).set({ status: 'closed', closedAt: new Date() }).where(and(eq(cashSessions.tillId, ctx.till.id), eq(cashSessions.status, 'open'))));
  });
});
