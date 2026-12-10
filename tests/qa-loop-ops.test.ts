import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { lotLevels, stockCounts, stockItems, stockLevels } from '@/modules/inventory/schema';
import { adjustStock, applyMovement, createCount, createLot, decideCount, discardCount, setCountLine, submitCount } from '@/modules/inventory/service';
import { createDocket } from '@/modules/orders/fulfilment';
import { decideProof, LOGO_TO_FOLLOW, sendProof, updateJob } from '@/modules/orders/jobs';
import { convertQuote, createQuote, sendQuote } from '@/modules/orders/quotes';
import { customisationJobs, deliveryDockets, quotes } from '@/modules/orders/schema';
import { addDays, diliDay, setRate } from '@/modules/platform/fx';
import { locations, settings } from '@/modules/platform/schema';
import { billedSoFar, cancelRts, createBill, createRts } from '@/modules/purchasing/payables';
import { poLines, purchaseOrders, supplierBills } from '@/modules/purchasing/schema';
import { createPo, createSupplier, decidePo, markOrdered, receivePo, setPoLine, submitPo } from '@/modules/purchasing/service';
import { createTransfer, markReady, receiveTransfer, shipTransfer } from '@/modules/purchasing/transfers';
import { orderLines, orders } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// Regression tests for the ops QA loop of 3 Dec 2026 (L1 findings O-2 to O-29): double-submits, proofs,
// damaged stock going back to the supplier, second bills, past schedule days, transfer messages, stock limits
// and discarding a count.

let owner: Actor, manager: Actor, sales: Actor, logistics: Actor, accountant: Actor;
let shop: number, shop2: number, shopCode: string;
let variantA: number, itemA: number, priceA: number;
const today = diliDay();
let previousPortal: unknown = undefined;

async function stockUp(stockItemId: number, locationId: number, qty: number, damaged = 0) {
  return withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId, code: `QA-${uid()}`, expiresOn: '2031-01-01' });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId, locationId, lotId: lot.id, deltas: { available: qty } }]);
    if (damaged) await applyMovement(tx, { organisationId: ORG, reason: 'damaged', staffId: owner.staffId }, [{ stockItemId, locationId, lotId: lot.id, deltas: { available: -damaged, damaged } }]);
    return lot;
  }, ORG);
}
const lotAt = async (lotId: number, locationId: number) => (await withOrg((tx) => tx.select().from(lotLevels).where(and(eq(lotLevels.lotId, lotId), eq(lotLevels.locationId, locationId))), ORG))[0];

/** A sent quote for one catalogue line, ready to convert. */
async function sentQuote(qty = 2) {
  const q = await createQuote(manager, { customerName: `QA ${uid()}`, lines: [{ variantId: variantA, title: 'x', quantity: qty, unitPriceCents: priceA }] });
  await sendQuote(manager, q.id);
  return q;
}

beforeAll(async () => {
  [owner, manager, sales, logistics, accountant] = await Promise.all((['owner', 'manager', 'sales_staff', 'logistics', 'accountant'] as const).map(seededActor));
  shopCode = `Q${uid().slice(0, 4).toUpperCase()}-01`;
  [shop, shop2] = await withOrg(async (tx) => (await tx.insert(locations).values([
    { organisationId: ORG, code: shopCode, name: 'QA loop ops shop', type: 'shop' },
    { organisationId: ORG, code: `${shopCode.slice(0, 5)}-02`, name: 'QA loop ops store', type: 'warehouse' },
  ]).returning()).map((r) => r.id), ORG);
  previousPortal = (await withOrg((tx) => tx.select().from(settings).where(eq(settings.key, 'portal_location_code')), ORG))[0]?.value;
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shopCode }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: shopCode } }), ORG);
  const [row] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(70), ORG);
  ({ v: variantA, si: itemA } = row);
  priceA = row.price ?? Math.round(Number(row.dollars) * 100);
  await stockUp(itemA, shop, 40);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: (previousPortal as string) ?? '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('double-submits (O-2, O-11)', () => {
  it('saves one draft quote for two clicks with the same form key, even at the same moment', async () => {
    const key = randomUUID();
    const name = `Double ${uid()}`;
    const input = { customerName: name, lines: [{ variantId: null, title: 'Logo setup', quantity: 1, unitPriceCents: 3000 }] };
    const [a, b] = await Promise.all([createQuote(sales, input, { idempotencyKey: key }), createQuote(sales, input, { idempotencyKey: key })]);
    expect(a.id).toBe(b.id);
    const rows = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.customerName, name)), ORG);
    expect(rows).toHaveLength(1);
  });

  it('creates one purchase order for two clicks with the same form key', async () => {
    const s = await createSupplier(owner, { name: `QA supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const key = randomUUID();
    const input = { supplierId: s.id, destinationId: shop, lines: [{ stockItemId: itemA, quantity: 3, unitCost: 500 }] };
    const a = await createPo(sales, input, { idempotencyKey: key });
    const b = await createPo(sales, input, { idempotencyKey: key });
    expect(b.id).toBe(a.id);
    expect(await withOrg((tx) => tx.select().from(purchaseOrders).where(eq(purchaseOrders.supplierId, s.id)), ORG)).toHaveLength(1);
  });

  it('a second Create order on a quote returns the order the first one made', async () => {
    const q = await sentQuote(1);
    const key = randomUUID();
    const a = await convertQuote(manager, q.id, { fulfilment: 'pickup' }, { idempotencyKey: key });
    const b = await convertQuote(manager, q.id, { fulfilment: 'pickup' }, { idempotencyKey: key });
    expect(b.id).toBe(a.id);
    expect(await withOrg((tx) => tx.select().from(orders).where(eq(orders.quoteId, q.id)), ORG)).toHaveLength(1);
    // Without the key (another tab, later) it is still refused
    await expect(convertQuote(manager, q.id, { fulfilment: 'pickup' })).rejects.toThrow(/sent quote/);
  });

  it('a second Create docket returns the same docket, not "only 0 ready"', async () => {
    const q = await sentQuote(2);
    const order = await convertQuote(manager, q.id, { fulfilment: 'delivery', deliveryAddress: 'Rua QA 1, Dili' });
    const [l] = await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)), ORG);
    // Paid first: an unpaid order gets no docket (Han, 3 Dec 2026: unpaid orders don't leave)
    await withOrg((tx) => tx.update(orders).set({ paidCents: order.totalCents, paymentStatus: 'paid' }).where(eq(orders.id, order.id)), ORG);
    const key = randomUUID();
    const input = { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 2 }], idempotencyKey: key };
    const a = await createDocket(logistics, input);
    const b = await createDocket(logistics, input);
    expect(b.id).toBe(a.id);
    expect(await withOrg((tx) => tx.select().from(deliveryDockets).where(eq(deliveryDockets.orderId, order.id)), ORG)).toHaveLength(1);
  });

  it('a second submit or approve of a count changes nothing and is not an error', async () => {
    const lot = await stockUp(itemA, shop2, 5);
    const c = await createCount(logistics, shop2, 'double');
    await setCountLine(logistics, c.id, { stockItemId: itemA, lotId: lot.id, counted: 4 });
    await submitCount(logistics, c.id);
    await expect(submitCount(logistics, c.id)).resolves.toBeUndefined();
    const first = await decideCount(manager, c.id, 'approve');
    const again = await decideCount(manager, c.id, 'approve');
    expect(again.groupId).toBe(first.groupId);
    expect((await lotAt(lot.id, shop2)).available).toBe(4); // applied once
    // A different decision is still refused
    await expect(decideCount(manager, c.id, 'reject')).rejects.toThrow(/submitted count/);
  });
});

describe('proofs (O-3, O-11)', () => {
  async function job(artwork: string | null) {
    const q = await sentQuote(1);
    const order = await convertQuote(manager, q.id, { fulfilment: 'pickup' });
    const [{ id }] = await withOrg((tx) => tx.insert(customisationJobs).values({ organisationId: ORG, number: `JOB-QA-${uid()}`, orderId: order.id, service: 'embroidery', status: 'awaiting_artwork', artwork }).returning(), ORG);
    return id;
  }

  it('refuses a proof that is not a link', async () => {
    const id = await job('/staff/customisation/logo/x.png');
    await expect(sendProof(logistics, id, { proof: 'not a url' })).rejects.toThrow(/as a link/);
    await expect(sendProof(logistics, id, { proof: 'https://example.com/mockup.png' })).resolves.toMatchObject({ path: expect.stringMatching(/^\/proof\//) });
  });

  it('refuses a proof while the customer’s logo is still to come, until the artwork is a file', async () => {
    const id = await job(LOGO_TO_FOLLOW);
    await expect(sendProof(logistics, id, { proof: '/staff/customisation/logo/mock.png' })).rejects.toThrow(/hasn’t arrived/);
    await expect(sendProof(logistics, id, { proof: '/staff/customisation/logo/mock.png', artwork: '/staff/customisation/logo/their-logo.png' })).resolves.toBeTruthy();
  });

  it('a double tap on Approve is not an error; a change of mind afterwards still is', async () => {
    const id = await job('/staff/customisation/logo/x.png');
    const { path } = await sendProof(logistics, id, { proof: 'https://example.com/m.png' });
    const token = path.split('/').pop()!;
    await decideProof(token, 'approved');
    await expect(decideProof(token, 'approved')).resolves.toBeUndefined();
    await expect(decideProof(token, 'rejected', 'changed my mind')).rejects.toThrow(/already been answered/);
  });

  it('won’t schedule a job in the past (O-15)', async () => {
    const id = await job(null);
    await withOrg((tx) => tx.update(customisationJobs).set({ status: 'approved' }).where(eq(customisationJobs.id, id)), ORG);
    await expect(updateJob(logistics, id, { status: 'scheduled', scheduledOn: addDays(today, -1) })).rejects.toThrow(/today or a later day/);
    await expect(updateJob(logistics, id, { status: 'scheduled', scheduledOn: today })).resolves.toMatchObject({ status: 'scheduled' });
  });
});

describe('purchasing (O-4, O-5, O-11, O-21)', () => {
  it('sends damaged units back to the supplier, and a cancelled return puts them back in damaged', async () => {
    const lot = await stockUp(itemA, shop, 6, 2); // 4 available, 2 damaged
    const s = await createSupplier(owner, { name: `QA supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const rts = await createRts(logistics, { supplierId: s.id, locationId: shop, reason: 'faulty', lines: [{ lotId: lot.id, quantity: 2, damaged: true }, { lotId: lot.id, quantity: 1 }] });
    expect(await lotAt(lot.id, shop)).toMatchObject({ available: 3, damaged: 0, onHold: 3 });
    await cancelRts(logistics, rts.id);
    expect(await lotAt(lot.id, shop)).toMatchObject({ available: 4, damaged: 2, onHold: 0 });
  });

  it('a second bill starts from what is not billed yet, and a double-click records one bill', async () => {
    await setRate(accountant, { currency: 'USD', rateDate: today, rate: 1 }).catch(() => null);
    const s = await createSupplier(owner, { name: `QA supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const po = await createPo(sales, { supplierId: s.id, destinationId: shop });
    await setPoLine(sales, po.id, { stockItemId: itemA, quantity: 12, unitCost: 800 });
    await submitPo(sales, po.id);
    await decidePo(manager, po.id, 'approve');
    await markOrdered(sales, po.id);
    const [line] = await withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, po.id)), ORG);
    await receivePo(logistics, po.id, { idempotencyKey: randomUUID(), lines: [{ poLineId: line.id, accept: 12, expiresOn: '2031-01-01' }] });
    const key = randomUUID();
    const input = { supplierId: s.id, poId: po.id, supplierRef: `QA-INV-${uid()}`, billDate: today, lines: [{ poLineId: line.id, quantity: 12, unitCost: 800 }] };
    const a = await createBill(accountant, input, { idempotencyKey: key });
    const b = await createBill(accountant, input, { idempotencyKey: key });
    expect(b.id).toBe(a.id);
    expect(await withOrg((tx) => tx.select().from(supplierBills).where(eq(supplierBills.poId, po.id)), ORG)).toHaveLength(1);
    const billed = await withOrg((tx) => billedSoFar(tx, po.id), ORG);
    expect(billed.get(line.id)).toBe(12); // the form's second bill fills in 12 - 12 = 0
  });

  it('a transfer closed with damaged and not-coming units doesn’t say "in full"', async () => {
    const lot = await stockUp(itemA, shop2, 4);
    const t = await createTransfer(logistics, { originId: shop2, destinationId: shop, lines: [{ lotId: lot.id, quantity: 3 }] });
    await markReady(logistics, t.id);
    await shipTransfer(logistics, t.id);
    const { transferLines } = await import('@/modules/purchasing/schema');
    const [tl] = await withOrg((tx) => tx.select().from(transferLines).where(eq(transferLines.transferId, t.id)), ORG);
    const r = await receiveTransfer(logistics, t.id, { lines: [{ lineId: tl.id, accept: 1, reject: 1, cancel: 1 }] });
    expect(r).toMatchObject({ done: true, rejected: 1, cancelled: 1 });
  });
});

describe('stock (O-27, O-29)', () => {
  it('refuses a stock change of more than 100,000 units', async () => {
    const [lvl] = await withOrg((tx) => tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, itemA), eq(stockLevels.locationId, shop))), ORG);
    await expect(adjustStock(owner, { stockItemId: itemA, locationId: shop, kind: 'correction', quantity: 99_999_999, note: 'typo', lotId: null, expectedVersion: lvl.version, idempotencyKey: randomUUID() }))
      .rejects.toThrow(/more than 100,000/);
  });

  it('discards an open count without touching stock, and only an open one', async () => {
    const lot = await stockUp(itemA, shop2, 3);
    const c = await createCount(logistics, shop2, 'by mistake');
    await setCountLine(logistics, c.id, { stockItemId: itemA, lotId: lot.id, counted: 99 });
    await discardCount(logistics, c.id);
    const [row] = await withOrg((tx) => tx.select().from(stockCounts).where(eq(stockCounts.id, c.id)), ORG);
    expect(row.status).toBe('discarded');
    expect((await lotAt(lot.id, shop2)).available).toBe(3);
    await expect(setCountLine(logistics, c.id, { stockItemId: itemA, lotId: lot.id, counted: 1 })).rejects.toThrow(/was discarded/); // message since QA loop 2, O2-11
    const c2 = await createCount(logistics, shop2);
    await setCountLine(logistics, c2.id, { stockItemId: itemA, lotId: lot.id, counted: 3 });
    await submitCount(logistics, c2.id);
    await expect(discardCount(logistics, c2.id)).rejects.toThrow(/Only an open count/);
  });
});
