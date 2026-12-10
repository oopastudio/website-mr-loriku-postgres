import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { rowsOf, withOrg } from '@/lib/db/client';
import { PermissionDenied, type Actor } from '@/lib/permissions';
import { variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { agedReceivables, balanceOf, createCompany, createCreditNote, createInvoice, recordCustomerPayment, releaseHold, runCreditHold, statement } from '@/modules/customers/service';
import { journal } from '@/modules/finance/journal';
import { lotLevels, stockItems, stockLevels } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { addDays, diliDay, setRate } from '@/modules/platform/fx';
import { locations } from '@/modules/platform/schema';
import { acceptVariance, agedPayables, createBill, createRts, creditRts, recordSupplierPayment, sendRts, threeWayMatch } from '@/modules/purchasing/payables';
import { costAdjustments, poLines, purchaseOrders, stockRules, supplierAllocations, supplierBills } from '@/modules/purchasing/schema';
import { addExtraCost, averageCost, createPo, createSupplier, decidePo, markOrdered, onHandTotal, receivePo, setPoLine, spread, submitPo } from '@/modules/purchasing/service';
import { createTransfer, markReady, receiveTransfer, setStockRule, shipTransfer, suggestions } from '@/modules/purchasing/transfers';
import { salesByDay } from '@/modules/reporting/service';
import { profitByCategory, refreshSalesDaily } from '@/modules/reporting/summaries';
import { ORG, seededActor, uid } from './helpers';

// M5 acceptance (brief A5): average cost and FX tests pass; three-way match flags variances.

let owner: Actor, manager: Actor, sales: Actor, logistics: Actor, accountant: Actor;
let shopA: number, shopB: number;
let item: number;
const today = diliDay();
const AUD = 0.65;

const level = (stockItemId: number, locationId: number) =>
  withOrg(async (tx) => (await tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, stockItemId), eq(stockLevels.locationId, locationId))))[0], ORG);
const avg = (stockItemId: number) => withOrg(async (tx) => (await tx.select().from(stockItems).where(eq(stockItems.id, stockItemId)))[0].avgCostCents, ORG);

/** An ordered AUD purchase order: 10 units at AUD 20.00, freight USD 13.00 and duty AUD 10.00. */
async function orderedPo(qty = 10, unitCost = 2000) {
  const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'AU', defaultCurrency: 'AUD', termsDays: 30, leadTimeDays: 21 });
  const po = await createPo(sales, { supplierId: s.id, destinationId: shopA });
  await setPoLine(sales, po.id, { stockItemId: item, quantity: qty, unitCost });
  await addExtraCost(sales, po.id, { type: 'freight', amount: 1300, currency: 'USD' });
  await addExtraCost(sales, po.id, { type: 'duty', amount: 1000, currency: 'AUD' });
  await submitPo(sales, po.id);
  await decidePo(manager, po.id, 'approve');
  await markOrdered(sales, po.id);
  const [line] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
  return { supplier: s, po, line };
}

beforeAll(async () => {
  [owner, manager, sales, logistics, accountant] = await Promise.all((['owner', 'manager', 'sales_staff', 'logistics', 'accountant'] as const).map(seededActor));
  const code = uid().slice(0, 4).toUpperCase();
  [shopA, shopB] = await withOrg(async (tx) => (await tx.insert(locations).values([
    { organisationId: ORG, code: `P${code}-01`, name: 'Purchasing test shop', type: 'shop' },
    { organisationId: ORG, code: `P${code}-02`, name: 'Purchasing test warehouse', type: 'warehouse' },
  ]).returning()).map((r) => r.id), ORG);
  const [row] = await withOrg((tx) => tx.select({ id: stockItems.id }).from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).where(eq(stockItems.tracked, true)).limit(1).offset(40), ORG);
  item = row.id;
  await setRate(accountant, { currency: 'AUD', rateDate: today, rate: AUD });
  await setRate(accountant, { currency: 'EUR', rateDate: today, rate: 1.08 });
});

describe('costing formulas', () => {
  it('average cost follows the spec formula', () => {
    expect(averageCost(10, 1000, 10, 2000)).toBe(1500);
    expect(averageCost(0, 1000, 5, 1234)).toBe(1234);
    expect(averageCost(-3, 1000, 5, 1234)).toBe(1234); // oversold: the new units set the cost
    expect(averageCost(3, 999, 0, 5000)).toBe(999);
    expect(averageCost(7, 1000, 3, 1001)).toBe(1000); // rounds to the cent
  });
  it('spreads an amount by weight without losing a cent', () => {
    const parts = spread(1000, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(spread(1950, [20000])).toEqual([1950]);
  });
});

describe('purchase orders and receiving', () => {
  it('fixes the rate at approval and keeps the USD estimate', async () => {
    const { po } = await orderedPo();
    const [p] = await withOrg((tx) => tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)), ORG);
    expect(Number(p.rateToUsd)).toBeCloseTo(AUD, 8);
    expect(p.rateDate).toBe(today);
    expect(p.estUsdCents).toBe(Math.round(20000 * AUD) + 1300 + Math.round(1000 * AUD)); // goods + freight + duty
    expect(p.status).toBe('ordered');
  });

  it('receiving updates average cost from the landed cost at the receipt rate', async () => {
    const { po, line } = await orderedPo();
    expect((await level(item, shopA)).incoming).toBeGreaterThanOrEqual(10);
    const incomingBefore = (await level(item, shopA)).incoming;
    const before = await withOrg(async (tx) => ({ onHand: await onHandTotal(tx, item), avg: (await tx.select().from(stockItems).where(eq(stockItems.id, item)))[0].avgCostCents }), ORG);
    const r = await receivePo(logistics, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 6, reject: 1, rejectReason: 'damaged', expiresOn: '2031-01-01' }] });
    // Landed: AUD 20 × 0.65 = 1300, plus (freight 1300 + duty 650) / 10 units = 195
    const landed = 1300 + 195;
    expect(await avg(item)).toBe(averageCost(before.onHand, before.avg, 6, landed));
    expect((await level(item, shopA)).incoming).toBe(incomingBefore - 7);
    expect(r.done).toBe(false);
    const [p] = await withOrg((tx) => tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id)), ORG);
    expect(p.status).toBe('partially_received');
  });

  it('over-receipt is allowed and flagged, and closes the order', async () => {
    const { po, line } = await orderedPo(5);
    const r = await receivePo(logistics, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 7, expiresOn: '2031-01-01' }] });
    expect(r.overReceived).toBe(2);
    expect(r.done).toBe(true);
  });

  it('a retried receipt with the same key posts once', async () => {
    const { po, line } = await orderedPo(4);
    const key = randomUUID();
    const body = { idempotencyKey: key, lines: [{ poLineId: line.id, accept: 2, expiresOn: '2031-01-01' }] };
    const a = await receivePo(logistics, po.id, body);
    const b = await receivePo(logistics, po.id, body);
    expect(b).toEqual(a);
    const [l] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.id, line.id)), ORG);
    expect(l.accepted).toBe(2);
  });

  it('whoever drafted a PO can’t receive it; a Manager can’t approve above their limit', async () => {
    const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'DE', defaultCurrency: 'EUR', termsDays: 30, leadTimeDays: 30 });
    const po = await createPo(manager, { supplierId: s.id, destinationId: shopA });
    await setPoLine(manager, po.id, { stockItemId: item, quantity: 100, unitCost: 10000 }); // EUR 10,000
    await submitPo(manager, po.id);
    await expect(decidePo(manager, po.id, 'approve')).rejects.toBeInstanceOf(PermissionDenied); // own PO
    const other = await createPo(sales, { supplierId: s.id, destinationId: shopA });
    await setPoLine(sales, other.id, { stockItemId: item, quantity: 100, unitCost: 10000 });
    await submitPo(sales, other.id);
    await expect(decidePo(manager, other.id, 'approve')).rejects.toThrow(/approval limit/);
    await decidePo(owner, other.id, 'approve');
    await markOrdered(manager, po.id).catch(() => null); // not approved: refused
    await decidePo(owner, po.id, 'approve');
    await markOrdered(manager, po.id);
    const [line] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
    await expect(receivePo(manager, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 1, expiresOn: '2031-01-01' }] })).rejects.toThrow(/drafted/);
    await expect(createPo(logistics, { supplierId: s.id, destinationId: shopA })).rejects.toBeInstanceOf(PermissionDenied);
  });

  it('the Owner may receive an order they drafted; a negative quantity says so (29 Nov test)', async () => {
    const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'AU', defaultCurrency: 'AUD', termsDays: 30, leadTimeDays: 21 });
    const po = await createPo(owner, { supplierId: s.id, destinationId: shopA });
    await setPoLine(owner, po.id, { stockItemId: item, quantity: 2, unitCost: 1000 });
    await submitPo(owner, po.id);
    await decidePo(owner, po.id, 'approve');
    await markOrdered(owner, po.id);
    const [line] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
    await expect(receivePo(owner, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: -1, expiresOn: '2031-01-01' }] })).rejects.toThrow(/can’t be negative/);
    await expect(receivePo(owner, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 2, expiresOn: '2031-01-01' }] })).resolves.toBeTruthy();
  });

  it('creates a draft with its lines in one go, merging repeats, and refuses bad lines', async () => {
    const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'AU', defaultCurrency: 'AUD', termsDays: 30, leadTimeDays: 21 });
    const po = await createPo(sales, { supplierId: s.id, destinationId: shopA, lines: [
      { stockItemId: item, quantity: 3, unitCost: 1000 },
      { stockItemId: item, quantity: 4, unitCost: 1250 }, // same item again: the last one wins
    ] });
    expect(po.status).toBe('draft');
    expect(po.goodsTotal).toBe(5000);
    const lines = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
    expect(lines.map((l) => [l.stockItemId, l.quantity, l.unitCost])).toEqual([[item, 4, 1250]]);
    await expect(createPo(sales, { supplierId: s.id, destinationId: shopA, lines: [{ stockItemId: item, quantity: 0, unitCost: 100 }] })).rejects.toThrow();
    await expect(createPo(sales, { supplierId: s.id, destinationId: shopA, lines: [{ stockItemId: 2_000_000_000, quantity: 1, unitCost: 100 }] })).rejects.toThrow(/no longer stocked/);
  });

  it('landed cost added after receipt splits between stock on hand and cost of goods', async () => {
    const { po, line } = await orderedPo(10);
    await receivePo(logistics, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 10, expiresOn: '2031-01-01' }] });
    const before = await withOrg(async (tx) => ({ onHand: await onHandTotal(tx, item), avg: (await tx.select().from(stockItems).where(eq(stockItems.id, item)))[0].avgCostCents }), ORG);
    await expect(addExtraCost(sales, po.id, { type: 'duty', amount: 5000, currency: 'USD' })).rejects.toBeInstanceOf(PermissionDenied);
    const r = await addExtraCost(accountant, po.id, { type: 'duty', amount: 5000, currency: 'USD' });
    const rows = await withOrg((tx) => tx.select().from(costAdjustments).where(eq(costAdjustments.extraCostId, r.adjustment!.extra.id)), ORG);
    expect(rows.reduce((n, x) => n + x.inStockUsdCents + x.soldUsdCents, 0)).toBe(5000);
    const inStockUnits = Math.min(before.onHand, 10);
    expect(rows[0].inStockUsdCents).toBe(Math.round((5000 * inStockUnits) / 10));
    expect(await avg(item)).toBe(Math.round((before.onHand * before.avg + rows[0].inStockUsdCents) / before.onHand));
  });
});

describe('supplier bills, three-way match and exchange gain or loss', () => {
  it('flags billed quantities above received and prices off the order', () => {
    const po = { lines: [{ id: 1, quantity: 10, unitCost: 2000, accepted: 8 }] };
    expect(threeWayMatch(po, [{ poLineId: 1, quantity: 8, unitCost: 2000 }], new Map(), 1)).toEqual([]);
    expect(threeWayMatch(po, [{ poLineId: 1, quantity: 8, unitCost: 2010 }], new Map(), 1)).toEqual([]); // within 1%
    const v = threeWayMatch(po, [{ poLineId: 1, quantity: 9, unitCost: 2100 }, { poLineId: null, quantity: 1, unitCost: 500, description: 'Mystery' }], new Map(), 1);
    expect(v.map((x) => x.kind).sort()).toEqual(['not_on_po', 'over_received', 'price']);
    expect(threeWayMatch(po, [{ poLineId: 1, quantity: 5, unitCost: 2000 }], new Map([[1, 6]]), 1).map((x) => x.kind)).toEqual(['over_ordered', 'over_received']);
  });

  it('a mismatched bill can’t be paid until accepted; payment records the exchange gain', async () => {
    const { supplier, po, line } = await orderedPo(10);
    await receivePo(logistics, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 8, expiresOn: '2031-01-01' }] });
    const bad = await createBill(accountant, { supplierId: supplier.id, poId: po.id, supplierRef: `INV-${uid()}`, billDate: today, lines: [{ poLineId: line.id, quantity: 10, unitCost: 2100 }] });
    expect(bad.match).toBe('variance');
    expect((bad.variances as { kind: string }[]).map((v) => v.kind).sort()).toEqual(['over_received', 'price']);
    await expect(recordSupplierPayment(accountant, { supplierId: supplier.id, paidOn: today, currency: 'AUD', amount: 21000, usdCents: 13000, allocations: [{ billId: bad.id, amount: 21000 }] })).rejects.toThrow(/doesn’t match/);
    await acceptVariance(accountant, bad.id, 'Price rise agreed by phone');

    // Costed at the receipt rate 0.65: AUD 210.00 → $136.50. Paid $126.00 (bank rate 0.60) → $10.50 gain.
    expect(bad.costedUsdCents).toBe(13650);
    const p = await recordSupplierPayment(accountant, { supplierId: supplier.id, paidOn: today, currency: 'AUD', amount: 21000, usdCents: 12600, allocations: [{ billId: bad.id, amount: 21000 }] });
    expect(p.fxGainCents).toBe(1050);
    const [b] = await withOrg((tx) => tx.select().from(supplierBills).where(eq(supplierBills.id, bad.id)), ORG);
    expect(b.status).toBe('paid');

    // Two part payments: the costed amounts add up to the bill exactly, the loss lands where it happened
    const ok = await createBill(accountant, { supplierId: supplier.id, poId: po.id, supplierRef: `INV-${uid()}`, billDate: today, lines: [], extras: [{ description: 'Freight', amount: 999 }] });
    await recordSupplierPayment(accountant, { supplierId: supplier.id, paidOn: today, currency: 'AUD', amount: 333, usdCents: 230, allocations: [{ billId: ok.id, amount: 333 }] });
    await recordSupplierPayment(accountant, { supplierId: supplier.id, paidOn: today, currency: 'AUD', amount: 666, usdCents: 460, allocations: [{ billId: ok.id, amount: 666 }] });
    const allocs = await withOrg((tx) => tx.select().from(supplierAllocations).where(eq(supplierAllocations.billId, ok.id)), ORG);
    expect(allocs.reduce((n, a) => n + a.costedUsdCents, 0)).toBe(ok.costedUsdCents);
    expect(allocs.reduce((n, a) => n + a.fxGainCents, 0)).toBe(ok.costedUsdCents - 690);
    await expect(createBill(accountant, { supplierId: supplier.id, poId: po.id, supplierRef: ok.supplierRef, billDate: today, lines: [], extras: [{ description: 'x', amount: 1 }] })).rejects.toThrow(/already recorded/);
    // The same reference in other letter case is the same bill (MySQL compared them case-insensitively too)
    await expect(createBill(accountant, { supplierId: supplier.id, poId: po.id, supplierRef: ok.supplierRef.toLowerCase(), billDate: today, lines: [], extras: [{ description: 'x', amount: 1 }] })).rejects.toThrow(/already recorded/);
    await expect(createBill(sales, { supplierId: supplier.id, supplierRef: 'X', billDate: today, lines: [{ quantity: 1, unitCost: 1 }] })).rejects.toBeInstanceOf(PermissionDenied);
    const aged = await withOrg((tx) => agedPayables(tx), ORG);
    expect(aged.find((a) => a.code === supplier.code)).toBeUndefined(); // all paid
  });
});

describe('transfers, returns to supplier and replenishment', () => {
  it('moves a lot between locations through ready, shipped and received', async () => {
    const lotId = await withOrg(async (tx) => {
      const lot = await createLot(tx, owner, { stockItemId: item, code: `T-${uid()}`, expiresOn: '2031-01-01' });
      await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: item, locationId: shopB, lotId: lot.id, deltas: { available: 20 } }]);
      return lot.id;
    }, ORG);
    const tr = await createTransfer(logistics, { originId: shopB, destinationId: shopA, lines: [{ lotId, quantity: 8 }] });
    await markReady(logistics, tr.id);
    expect((await level(item, shopB)).committed).toBe(8);
    const aBefore = await level(item, shopA);
    await shipTransfer(logistics, tr.id);
    expect((await level(item, shopB)).committed).toBe(0);
    expect((await level(item, shopA)).incoming).toBe(aBefore.incoming + 8);
    const [line] = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select id from transfer_lines where transfer_id = ${tr.id}`), ORG));
    const r = await receiveTransfer(logistics, tr.id, { lines: [{ lineId: Number(line.id), accept: 6, reject: 1, cancel: 1 }] });
    expect(r.done).toBe(true);
    const a = await level(item, shopA), b = await level(item, shopB);
    expect(a.incoming).toBe(aBefore.incoming);
    expect(a.available).toBe(aBefore.available + 6);
    expect(a.damaged).toBe(aBefore.damaged + 1);
    expect(b.available).toBe(13); // 20 − 8 + 1 cancelled
    await expect(createTransfer(sales, { originId: shopB, destinationId: shopA, lines: [{ lotId, quantity: 1 }] })).rejects.toBeInstanceOf(PermissionDenied);
  });

  it('suggests a transfer from the warehouse before a purchase order', async () => {
    const other = await withOrg(async (tx) => (await tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.tracked, true)).limit(1).offset(41))[0].id, ORG);
    await withOrg(async (tx) => {
      const lot = await createLot(tx, owner, { stockItemId: other, code: `R-${uid()}`, expiresOn: '2031-01-01' });
      await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: other, locationId: shopB, lotId: lot.id, deltas: { available: 7 } }]);
    }, ORG);
    await withOrg((tx) => tx.delete(stockRules).where(eq(stockRules.stockItemId, other)), ORG); // rules left by earlier runs
    await setStockRule(manager, { stockItemId: other, locationId: shopB, minQty: 2, maxQty: 10 });
    const aHave = (await level(other, shopA))?.available ?? 0;
    await setStockRule(manager, { stockItemId: other, locationId: shopA, minQty: aHave + 5, maxQty: aHave + 12 });
    const s = (await withOrg((tx) => suggestions(tx), ORG)).filter((x) => x.stockItemId === other && x.toId === shopA);
    // Transfers first (warehouses first), then a purchase for what's left: together they reach the maximum
    const lastTransfer = s.map((x) => x.kind).lastIndexOf('transfer');
    expect(lastTransfer).toBeGreaterThanOrEqual(0);
    expect(s.slice(0, lastTransfer + 1).every((x) => x.kind === 'transfer')).toBe(true);
    expect(s.reduce((n, x) => n + x.quantity, 0)).toBe(12);
    const fromB = s.find((x) => x.kind === 'transfer' && x.fromId === shopB);
    expect(fromB?.quantity ?? 0).toBeLessThanOrEqual(5); // never below the warehouse's own minimum (7 − 2)
  });

  it('a return to supplier holds the units, sends them, and records the credit', async () => {
    const lotId = await withOrg(async (tx) => {
      const lot = await createLot(tx, owner, { stockItemId: item, code: `RTS-${uid()}`, expiresOn: '2031-01-01' });
      await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: item, locationId: shopA, lotId: lot.id, deltas: { available: 4 } }]);
      return lot.id;
    }, ORG);
    const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'AU', defaultCurrency: 'AUD', termsDays: 30, leadTimeDays: 21 });
    const rts = await createRts(logistics, { supplierId: s.id, locationId: shopA, reason: 'faulty', lines: [{ lotId, quantity: 3 }] });
    const lot = async () => (await withOrg((tx) => tx.select().from(lotLevels).where(and(eq(lotLevels.lotId, lotId), eq(lotLevels.locationId, shopA))), ORG))[0];
    expect(await lot()).toMatchObject({ available: 1, onHold: 3 });
    await sendRts(logistics, rts.id);
    expect(await lot()).toMatchObject({ available: 1, onHold: 0 });
    await expect(creditRts(accountant, rts.id, { supplierRef: `CN-${uid()}`, billDate: today, currency: 'USD', amount: 6000 })).rejects.toThrow(/bills in AUD/);
    const credit = await creditRts(accountant, rts.id, { supplierRef: `CN-${uid()}`, billDate: today, currency: 'AUD', amount: 6000 });
    expect(credit.kind).toBe('credit');
    expect(credit.costedUsdCents).toBe(Math.round(6000 * AUD));
  });
});

describe('customer invoices, statements and credit hold', () => {
  it('blocks invoices over the limit or overdue until the hold is released', async () => {
    const c = await createCompany(owner, { name: `School ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 100000 });
    const a = await createInvoice(accountant, { companyId: c.id, issuedOn: addDays(today, -45), lines: [{ description: 'Polo shirts', quantity: 20, unitPriceCents: 2000 }] });
    const b = await createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Caps', quantity: 10, unitPriceCents: 500 }] });
    expect(Number(b.number.slice(-5))).toBeGreaterThan(Number(a.number.slice(-5)));
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Boots', quantity: 10, unitPriceCents: 9000 }] })).rejects.toThrow(/credit limit/);

    // a is 15 days overdue: held once it passes the setting (30 days); not yet
    expect(await withOrg((tx) => runCreditHold(tx, ORG, today), ORG)).not.toContainEqual(expect.stringContaining(c.name));
    const later = addDays(today, 20);
    const held = await withOrg((tx) => runCreditHold(tx, ORG, later), ORG);
    expect(held.some((h) => h.startsWith(c.name))).toBe(true);
    const [row] = await withOrg((tx) => tx.select().from(companies).where(eq(companies.id, c.id)), ORG);
    expect(row.onHold).toBe(true);
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Socks', quantity: 1, unitPriceCents: 100 }] })).rejects.toThrow(/credit hold/);
    await expect(releaseHold(manager, c.id, 'Paying Friday')).rejects.toBeInstanceOf(PermissionDenied);
    await releaseHold(accountant, c.id, 'Paying Friday');
    await createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Socks', quantity: 1, unitPriceCents: 100 }] });

    // Payment goes oldest first; a credit note reduces the balance; the statement agrees with the balance
    const { allocated } = await recordCustomerPayment(accountant, { companyId: c.id, method: 'bank_transfer', reference: 'BNCTL 123', amountCents: 45000 });
    expect(allocated).toBe(45000);
    await createCreditNote(accountant, { companyId: c.id, invoiceId: b.id, amountCents: 1000, reason: 'Two caps faulty' });
    const bal = await withOrg((tx) => balanceOf(tx, c.id), ORG);
    expect(bal).toBe(40000 + 5000 + 100 - 45000 - 1000);
    const st = await withOrg((tx) => statement(tx, c.id, addDays(today, -60), today), ORG);
    expect(st.closing).toBe(bal);
    const aged = await withOrg((tx) => agedReceivables(tx), ORG);
    const mine = aged.find((r) => r.companyId === c.id)!;
    expect(mine.total - mine.unallocated).toBe(bal);
  });
});

describe('reports and the accounting export', () => {
  it('every journal entry balances', async () => {
    const lines = await withOrg((tx) => journal(tx, addDays(today, -60), today), ORG);
    expect(lines.length).toBeGreaterThan(0);
    const by = new Map<string, number>();
    for (const l of lines) by.set(l.reference, (by.get(l.reference) ?? 0) + l.debit - l.credit);
    for (const [ref, diff] of by) expect(diff, ref).toBe(0);
    expect(lines.some((l) => l.journal === 'supplier_payment' && l.account === 'fx')).toBe(true);
  });

  it('the profit report reads summaries that match raw sales', async () => {
    const r = { from: addDays(today, -30), to: today };
    await withOrg((tx) => refreshSalesDaily(tx, ORG, null), ORG);
    const [raw, summ] = await withOrg(async (tx) => [await salesByDay(tx, r), await profitByCategory(tx, r)] as const, ORG);
    expect(summ.reduce((n, x) => n + x.net, 0)).toBe(raw.reduce((n, x) => n + x.net, 0));
    const rawCovered = raw.reduce((n, x) => n + x.net - x.uncovered, 0);
    expect(summ.reduce((n, x) => n + x.net - x.uncovered, 0)).toBe(rawCovered);
  });
});
