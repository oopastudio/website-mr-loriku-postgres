import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { moneyCents, MONEY_INPUT_ERROR } from '@/lib/money-input';
import { products, variants } from '@/modules/catalogue/schema';
import { createCompany } from '@/modules/customers/service';
import { registerDevice } from '@/modules/identity/admin';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { portalLocationId } from '@/modules/orders/pricing';
import { discountFor, savePromotion, unitDiscounts } from '@/modules/orders/promotions';
import { createQuote } from '@/modules/orders/quotes';
import { promotions } from '@/modules/orders/schema';
import { diliDay, setRate } from '@/modules/platform/fx';
import { locations } from '@/modules/platform/schema';
import { createRts, creditRts, sendRts } from '@/modules/purchasing/payables';
import { poLines, purchaseOrders, receiptLines } from '@/modules/purchasing/schema';
import { createPo, createSupplier, decidePo, markOrdered, overApprovalLimit, receivePo, setPoLine, submitPo } from '@/modules/purchasing/service';
import { orders, payments } from '@/modules/sales/schema';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// Regression tests for the back-office QA loop of 3 Dec 2026, iteration 5 (B5-n): stacked promotions, amount and
// quantity caps, the credit limit cap, supplier credits at the real cost, mobile wallets with no reference, $0
// orders, the earliest exchange rate, the PO approval limit on the page and promotion counts.

let owner: Actor, manager: Actor, sales: Actor, accountant: Actor;
let shop: number;
let polo: { v: number; si: number; price: number };
const today = diliDay();
const made: number[] = []; // promotions to switch off afterwards

const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const checkout = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({ clientId: randomUUID(), lines: [], fulfilment: 'pickup', paymentMethod: 'pay_at_pickup', name: 'QA5 Back', phone: phone(), email: `qa5b-${uid()}@test.invalid`, ...over });
async function promo(input: Parameters<typeof savePromotion>[1]) {
  const p = await savePromotion(owner, input);
  made.push(p.id);
  return p;
}

beforeAll(async () => {
  [owner, manager, sales, accountant] = await Promise.all((['owner', 'manager', 'sales_staff', 'accountant'] as const).map(seededActor));
  shop = await withOrg((tx) => portalLocationId(tx), ORG);
  const [r] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(95), ORG);
  polo = { v: r.v, si: r.si, price: r.price ?? Math.round(Number(r.dollars) * 100) };
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: polo.si, expiresOn: null });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: polo.si, locationId: shop, lotId: lot.id, deltas: { available: 60 } }]);
  }, ORG);
});

afterAll(async () => {
  if (made.length) await withOrg((tx) => tx.update(promotions).set({ active: false }).where(inArray(promotions.id, made)), ORG);
});

describe('stacked promotions work on what the earlier ones left (B5-1)', () => {
  it('a bundle after "buy 3 get 1" bundles only the units still to pay', () => {
    const units = Array.from({ length: 16 }, () => 1990);
    const free = unitDiscounts({ kind: 'buy_x_get_y', value: 0, buyQty: 3, getQty: 1 }, units);
    expect(free.reduce((n, u) => n + u, 0)).toBe(4 * 1990);
    const left = units.map((u, i) => u - free[i]);
    const bundle = unitDiscounts({ kind: 'bundle', value: 100, buyQty: 2, getQty: null }, left);
    expect(bundle.every((o, i) => o <= left[i])).toBe(true);
    expect(16 * 1990 - 4 * 1990 - bundle.reduce((n, u) => n + u, 0)).toBe(600); // 12 polos at $1 per 2
    // Two 50% offers leave a quarter, not nothing
    const half = unitDiscounts({ kind: 'percent', value: 50, buyQty: null, getQty: null }, units);
    const again = unitDiscounts({ kind: 'percent', value: 50, buyQty: null, getQty: null }, units.map((u, i) => u - half[i]));
    expect(16 * 1990 - half.reduce((n, u) => n + u, 0) - again.reduce((n, u) => n + u, 0)).toBe(4 * 1990);
  });

  it('keeps the single-promotion amounts as they were', () => {
    const lines = [{ quantity: 3, unitPriceCents: 999 }, { quantity: 1, unitPriceCents: 1 }];
    expect(discountFor({ kind: 'percent', value: 15, buyQty: null, getQty: null }, lines)).toBe(Math.floor((2998 * 15) / 100));
    expect(discountFor({ kind: 'fixed', value: 5000, buyQty: null, getQty: null }, lines)).toBe(2998);
    expect(discountFor({ kind: 'buy_x_get_y', value: 0, buyQty: 3, getQty: 1 }, lines)).toBe(1);
    expect(discountFor({ kind: 'bundle', value: 1500, buyQty: 2, getQty: null }, lines)).toBe(1998 - 1500);
  });

  it('the tester’s cart: 16 polos with "buy 3 get 1" and a stackable $1-per-2 bundle come to $6.00, not $0.00', async () => {
    const buy = `QA5G${uid().toUpperCase()}`, bun = `QA5U${uid().toUpperCase()}`;
    await promo({ name: `QA5 back buy 3 get 1 ${uid()}`, code: buy, kind: 'buy_x_get_y', value: 0, buyQty: 3, getQty: 1, scope: { variantIds: [polo.v] }, channels: ['staff'] });
    await promo({ name: `QA5 back bundle ${uid()}`, code: bun, kind: 'bundle', value: 100, buyQty: 2, scope: { variantIds: [polo.v] }, stackable: true, channels: ['staff'] });
    const { order } = await placeOrder(null, checkout({ codes: [buy, bun], lines: [{ variantId: polo.v, quantity: 16 }] }), { staff: manager });
    expect(order.subtotalCents).toBe(16 * polo.price);
    expect(order.totalCents - (order.deliveryFeeCents ?? 0) - (order.taxCents ?? 0)).toBe(600);
  });
});

describe('a $0.00 order needs no payment (B5-6)', () => {
  it('is paid, with no $0 transfer waiting', async () => {
    const code = `QA5Z${uid().toUpperCase()}`;
    await promo({ name: `QA5 back free ${uid()}`, code, kind: 'fixed', value: 100_000, scope: { variantIds: [polo.v] }, channels: ['staff'] });
    const { order } = await placeOrder(null, checkout({ codes: [code], paymentMethod: 'bank_transfer', lines: [{ variantId: polo.v, quantity: 1 }] }), { staff: manager });
    expect(order.totalCents).toBe(0);
    expect(order.paymentStatus).toBe('paid');
    expect(await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, order.id)), ORG)).toEqual([]);
  });
});

describe('amounts and quantities have a ceiling (B5-2, B5-3, B5-11)', () => {
  it('reads nothing above $1,000,000.00', () => {
    for (const raw of ['99999999', '21474836.48', '1000000.01', '-1000000.01']) expect(moneyCents(raw), raw).toBeNaN();
    expect(moneyCents('1000000')).toBe(100_000_000);
    expect(MONEY_INPUT_ERROR).toBe('Enter the amount like 12.50, up to $1,000,000.00.');
  });

  it('refuses a quote line over 100,000 or a quote over $10,000,000.00, instead of crashing', async () => {
    const line = (quantity: number, unitPriceCents: number) => ({ customerName: `QA5 range ${uid()}`, lines: [{ variantId: null, title: 'QA5 range line', quantity, unitPriceCents }] });
    await expect(createQuote(sales, line(99_999_999, 100))).rejects.toThrow('A line can have up to 100,000. Check the quantity.');
    await expect(createQuote(sales, line(100_000, 20_000))).rejects.toThrow('The quote comes to more than $10,000,000.00. Check the quantities and prices.');
    await expect(createQuote(sales, line(1, NaN))).rejects.toThrow('QA5 range line: enter the price as an amount up to $1,000,000.00, like 12.50.');
  });

  it('caps the credit limit at $1,000,000.00', async () => {
    await expect(createCompany(owner, { name: `QA5 cap ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 99_999_999_999_900 })).rejects.toThrow('The credit limit can be up to $1,000,000.00. Check the amount.');
    await expect(createCompany(owner, { name: `QA5 cap ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 100_000_001 })).rejects.toThrow(/up to \$1,000,000.00/);
  });

  it('wants promotion counts as whole numbers in range', async () => {
    const base = { name: `QA5 back counts ${uid()}`, kind: 'buy_x_get_y' as const, value: 0, buyQty: 3, getQty: 1, active: false };
    for (const bad of [{ buyQty: -1 }, { getQty: -1 }, { buyQty: 99_999_999_999 }, { buyQty: 2.5 }, { getQty: NaN }]) await expect(savePromotion(owner, { ...base, ...bad }), JSON.stringify(bad)).rejects.toThrow('Enter how many to buy and how many are free as whole numbers from 1 to 100,000.');
    for (const buyQty of [1, 2.5, 100_001]) await expect(savePromotion(owner, { ...base, kind: 'bundle', value: 1000, buyQty, getQty: null })).rejects.toThrow('Enter the bundle size as a whole number from 2 to 100,000.');
    for (const usageLimit of [-1, 0, NaN]) await expect(savePromotion(owner, { ...base, usageLimit })).rejects.toThrow(/uses in total as a whole number/);
    await expect(savePromotion(owner, { ...base, perCustomerLimit: -3 })).rejects.toThrow(/uses per customer as a whole number/);
  });
});

describe('purchasing (B5-4, B5-10)', () => {
  it('accepts a supplier credit at the price the returned units were bought at, above the blended average', async () => {
    // 50 on hand at $5.00 average, then 2 bought at $20.00: the average is about $5.58, the returned units cost $20.00
    await withOrg(async (tx) => {
      const lot = await createLot(tx, owner, { stockItemId: polo.si, expiresOn: null });
      await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: polo.si, locationId: shop, lotId: lot.id, deltas: { available: 50 } }]);
      await tx.update(stockItems).set({ avgCostCents: 500 }).where(eq(stockItems.id, polo.si));
    }, ORG);
    const s = await createSupplier(owner, { name: `QA5 back supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const po = await createPo(owner, { supplierId: s.id, destinationId: shop });
    await setPoLine(owner, po.id, { stockItemId: polo.si, quantity: 2, unitCost: 2000 });
    await submitPo(owner, po.id);
    await decidePo(owner, po.id, 'approve');
    await markOrdered(owner, po.id);
    const [line] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
    await receivePo(owner, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 2 }] });
    const [got] = await withOrg((tx) => tx.select().from(receiptLines).where(eq(receiptLines.poLineId, line.id)), ORG);
    const [{ avg }] = await withOrg((tx) => tx.select({ avg: stockItems.avgCostCents }).from(stockItems).where(eq(stockItems.id, polo.si)), ORG);
    expect(avg * 2 * 1.25).toBeLessThan(4000); // the old check refused $40.00
    const rts = await createRts(owner, { supplierId: s.id, poId: po.id, locationId: shop, reason: 'faulty', lines: [{ lotId: got.lotId!, quantity: 2 }] });
    await sendRts(owner, rts.id);
    await expect(creditRts(accountant, rts.id, { supplierRef: `QA5-CN-${uid()}`, billDate: today, currency: 'USD', amount: 5001 })).rejects.toThrow(/well above the \$40.00/);
    const credit = await creditRts(accountant, rts.id, { supplierRef: `QA5-CN-${uid()}`, billDate: today, currency: 'USD', amount: 4000 });
    expect(credit.total).toBe(4000);
  });

  it('knows a submitted order is above a Manager’s approval limit before they click Approve', async () => {
    const s = await createSupplier(owner, { name: `QA5 back supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const po = await createPo(sales, { supplierId: s.id, destinationId: shop });
    await setPoLine(sales, po.id, { stockItemId: polo.si, quantity: 1000, unitCost: 2000 }); // $20,000, above the $500 default
    await submitPo(sales, po.id);
    const row = async () => (await withOrg((tx) => tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)), ORG))[0];
    const over = await withOrg(async (tx) => overApprovalLimit(tx, manager, await row()), ORG);
    expect(over?.usd).toBe(2_000_000);
    expect(await withOrg(async (tx) => overApprovalLimit(tx, owner, await row()), ORG)).toBeNull();
    await expect(decidePo(manager, po.id, 'approve')).rejects.toThrow(/above your approval limit/);
  });
});

describe('the earliest exchange rate is checked against the next one (B5-7)', () => {
  it('refuses a typo before the first rate on file', async () => {
    const [first] = await withOrg((tx) => tx.execute(sql`select min(rate_date) as d from exchange_rates where currency = 'AUD'`), ORG) as unknown as [{ d: string | Date }[]];
    const d = first[0]?.d;
    expect(d).toBeTruthy();
    const earliest = (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
    const before = new Date(Date.parse(`${earliest}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    await expect(setRate(accountant, { currency: 'AUD', rateDate: before, rate: 0.000063 })).rejects.toThrow(/more than 10 times lower than the next one/);
  });
});

describe('a mobile wallet payment with no reference isn’t money in (B5-5)', () => {
  let ctx: TillContext;
  let seq = 0;
  let sessionId = '';
  let cashier = { id: 0, token: '' };
  type SaleOp = Extract<TillOp, { kind: 'sale' }>;
  const sale = (o: Partial<SaleOp> = {}): SaleOp => ({
    kind: 'sale', id: randomUUID(), number: saleNumber(ctx.till.code, ++seq, new Date(), false), sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date().toISOString(),
    lines: [{ variantId: polo.v, title: 'QA5 polo', quantity: 1, unitPriceCents: polo.price, discountCents: 0 }], cartDiscountCents: 0,
    payments: [], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
  });
  const wallet = (reference?: string) => [{ method: 'wallet' as const, amountCents: polo.price, ...(reference ? { reference } : {}) }];
  const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];

  beforeAll(async () => {
    const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'QA loop 5 till test shop' }).$returningId());
    const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
    ctx = (await resolveTill(token))!;
    ctx.till.allowOversell = true;
    const fresh = await freshStaff(owner, 'cashier');
    const unlocked = await unlockWithPin(ctx, fresh.pin);
    cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
    sessionId = randomUUID();
    const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date(Date.now() - 600_000).toISOString(), floatCents: 10000 }]);
    expect(r.ok).toBe(true);
  });

  it('refuses a blank-reference wallet sale with no customer', async () => {
    const r = await one(sale({ payments: wallet() }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toBe('A mobile wallet payment with no reference isn’t money in yet. Add the wallet reference, or the customer’s name or phone so it can be collected.');
  });

  it('keeps it waiting, and the sale unpaid, when the customer is named', async () => {
    const op = sale({ customer: { name: 'QA5 Ana' }, payments: wallet() });
    expect((await one(op)).ok).toBe(true);
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)), ORG);
    const [p] = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, o.id)), ORG);
    expect(p).toMatchObject({ method: 'wallet', status: 'awaiting' });
    expect(o).toMatchObject({ paymentStatus: 'unpaid', paidCents: 0 });
  });

  it('a wallet payment with a real reference is paid', async () => {
    const op = sale({ payments: wallet(`QA5W${uid()}`).map((p) => ({ ...p, confirmed: true })) /* (Han, 3 Dec 2026: the cashier confirms it arrived) */ });
    expect((await one(op)).ok).toBe(true);
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)), ORG);
    expect(o.paymentStatus).toBe('paid');
  });
});
