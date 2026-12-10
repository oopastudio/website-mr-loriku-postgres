import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '@/lib/audit/schema';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { handOver, markReady } from '@/modules/orders/checkout';
import { createDocket, dispatchDocket, recordDelivery } from '@/modules/orders/fulfilment';
import { convertQuote, createQuote, sendQuote } from '@/modules/orders/quotes';
import { deliveryDockets } from '@/modules/orders/schema';
import { releaseUnpaid } from '@/modules/orders/unpaid';
import { locations, settings } from '@/modules/platform/schema';
import { orderLines, orders } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// (Han, 3 Dec 2026: unpaid orders don't leave) An order that isn't fully paid gets no docket, isn't dispatched
// or signed for, and isn't handed over, unless it is on a business account's terms or a Manager or Owner
// releases it with a reason (audited). QA loop 2026-12-03, L1-O1: ORD-26-00404 left with $79.60 owed.

let owner: Actor, manager: Actor, logistics: Actor;
let shop: number, variantA: number, itemA: number, priceA: number;
let previousPortal: unknown = undefined;

/** A converted quote: a bank-transfer order with nothing paid. */
async function unpaidOrder(fulfilment: 'delivery' | 'pickup' = 'delivery', qty = 1) {
  const q = await createQuote(manager, { customerName: `Unpaid ${uid()}`, lines: [{ variantId: variantA, title: 'x', quantity: qty, unitPriceCents: priceA }] });
  await sendQuote(manager, q.id);
  const o = await convertQuote(manager, q.id, fulfilment === 'delivery' ? { fulfilment, deliveryAddress: 'Rua QA 1, Dili' } : { fulfilment });
  const [l] = await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, o.id)), ORG);
  return { o, l };
}
const payInFull = (orderId: number) => withOrg((tx) => tx.update(orders).set({ paidCents: sql`${orders.totalCents}`, paymentStatus: 'paid' }).where(eq(orders.id, orderId)), ORG);
const releases = (orderId: number) => withOrg((tx) => tx.select().from(auditEvents).where(and(eq(auditEvents.action, 'order.release_unpaid'), eq(auditEvents.entityType, 'order'), eq(auditEvents.entityId, String(orderId)))), ORG);
const sign = (docketId: number) => recordDelivery(logistics, docketId, { clientId: `t-${uid()}`, receivedByName: 'Ana', signature: 'data:image/png;base64,AAAA' });

beforeAll(async () => {
  [owner, manager, logistics] = await Promise.all((['owner', 'manager', 'logistics'] as const).map(seededActor));
  const code = `U${uid().slice(0, 4).toUpperCase()}-01`;
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code, name: 'Unpaid dispatch shop', type: 'shop' }).returning(), ORG);
  previousPortal = (await withOrg((tx) => tx.select().from(settings).where(eq(settings.key, 'portal_location_code')), ORG))[0]?.value;
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: code }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: code } }), ORG);
  const [row] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(71), ORG);
  ({ v: variantA, si: itemA } = row);
  priceA = row.price ?? Math.round(Number(row.dollars) * 100);
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: itemA, code: `UP-${uid()}`, expiresOn: '2031-01-01' });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: itemA, locationId: shop, lotId: lot.id, deltas: { available: 30 } }]);
  }, ORG);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: (previousPortal as string) ?? '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('unpaid orders don’t leave', () => {
  it('refuses a docket for an unpaid retail order, saying what is owed and what to do', async () => {
    const { o, l } = await unpaidOrder();
    const owed = `$${(o.totalCents / 100).toFixed(2)}`;
    await expect(createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] })).rejects.toThrow(`Unpaid: ${owed} still owed. Wait for payment, or ask a Manager to release it.`);
    expect(await withOrg((tx) => tx.select().from(deliveryDockets).where(eq(deliveryDockets.orderId, o.id)), ORG)).toHaveLength(0);
  });

  it('refuses to dispatch or sign a docket whose order is no longer paid (a payment reversed)', async () => {
    const { o, l } = await unpaidOrder();
    await payInFull(o.id);
    const d = await createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] });
    await withOrg((tx) => tx.update(orders).set({ paidCents: 0, paymentStatus: 'unpaid' }).where(eq(orders.id, o.id)), ORG);
    await expect(dispatchDocket(logistics, d.id)).rejects.toThrow(/^Unpaid: \$[\d.]+ still owed\. Wait for payment/);
    // Already out before the rule: the driver isn't let sign it off unpaid
    await payInFull(o.id);
    await dispatchDocket(logistics, d.id);
    await withOrg((tx) => tx.update(orders).set({ paidCents: 0, paymentStatus: 'unpaid' }).where(eq(orders.id, o.id)), ORG);
    await expect(sign(d.id)).rejects.toThrow(/Don’t leave the goods\. Call the shop: a Manager can release it\./);
  });

  it('lets a fully paid order be docketed, dispatched and signed for', async () => {
    const { o, l } = await unpaidOrder();
    await payInFull(o.id);
    const d = await createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] });
    await dispatchDocket(logistics, d.id);
    const r = await sign(d.id);
    expect(r.docket.status).toBe('delivered');
  });

  it('a deposit alone isn’t enough: the whole order is paid first', async () => {
    const { o, l } = await unpaidOrder('delivery', 2);
    await withOrg((tx) => tx.update(orders).set({ depositDueCents: 500, paidCents: 500, paymentStatus: 'partially_paid' }).where(eq(orders.id, o.id)), ORG);
    await expect(createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 2 }] })).rejects.toThrow(`Unpaid: $${((o.totalCents - 500) / 100).toFixed(2)} still owed.`);
  });

  it('lets a business account on payment terms go out unpaid', async () => {
    const { o, l } = await unpaidOrder();
    const [{ id: companyId }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `B-U${uid().slice(0, 5)}`, name: `Terms ${uid()}`, creditLimitCents: 1_000_000, paymentTermsDays: 30 }).returning(), ORG);
    await withOrg((tx) => tx.update(orders).set({ paymentMethod: 'terms', companyId }).where(eq(orders.id, o.id)), ORG);
    const d = await createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] });
    await dispatchDocket(logistics, d.id);
    expect((await sign(d.id)).docket.status).toBe('delivered');
  });

  it('a Manager’s release with a reason lets it go, and is audited and noted on the order', async () => {
    const { o, l } = await unpaidOrder();
    await releaseUnpaid(manager, o.id, '  School pays on delivery, agreed by phone  ');
    const [a] = await releases(o.id);
    expect(a.actorStaffId).toBe(manager.staffId);
    expect(a.after).toMatchObject({ owedCents: o.totalCents, reason: 'School pays on delivery, agreed by phone', number: o.number });
    const [after] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, o.id)), ORG);
    expect(after.note).toContain(`Released unpaid with $${(o.totalCents / 100).toFixed(2)} owed by ${manager.name}: School pays on delivery, agreed by phone`);
    // The release covers every later step
    const d = await createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] });
    await dispatchDocket(logistics, d.id);
    expect((await sign(d.id)).docket.status).toBe('delivered');
  });

  it('an Owner can release a pickup, which is then handed over unpaid', async () => {
    const { o } = await unpaidOrder('pickup');
    await markReady(logistics, o.id);
    const [{ pickupCode }] = await withOrg((tx) => tx.select({ pickupCode: orders.pickupCode }).from(orders).where(eq(orders.id, o.id)), ORG);
    await expect(handOver(manager, o.id, { code: pickupCode! })).rejects.toThrow(/Take payment before handing over, or ask a Manager to release it\./);
    await releaseUnpaid(owner, o.id, 'Regular customer, pays Friday');
    await handOver(manager, o.id, { code: pickupCode! });
    const [done] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, o.id)), ORG);
    expect(done.status).toBe('completed');
    expect(await releases(o.id)).toHaveLength(1);
  });

  it('a paid pickup is handed over as before', async () => {
    const { o } = await unpaidOrder('pickup');
    await markReady(logistics, o.id);
    const [{ pickupCode, totalCents }] = await withOrg((tx) => tx.select({ pickupCode: orders.pickupCode, totalCents: orders.totalCents }).from(orders).where(eq(orders.id, o.id)), ORG);
    await handOver(manager, o.id, { code: pickupCode!, payment: { method: 'cash', amountCents: totalCents } });
    expect((await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, o.id)), ORG))[0].status).toBe('completed');
  });

  it('refuses a release with no reason, or by Logistics, and nothing is audited', async () => {
    const { o, l } = await unpaidOrder();
    await expect(releaseUnpaid(manager, o.id, '   ')).rejects.toThrow('Say why this unpaid order can go out.');
    await expect(releaseUnpaid(logistics, o.id, 'Driver says it is fine')).rejects.toThrow('Only a Manager or Owner can release an unpaid order.');
    expect(await releases(o.id)).toHaveLength(0);
    await expect(createDocket(logistics, { orderId: o.id, lines: [{ orderLineId: l.id, quantity: 1 }] })).rejects.toThrow(/^Unpaid:/);
  });

  it('refuses to release an order that is already paid', async () => {
    const { o } = await unpaidOrder();
    await payInFull(o.id);
    await expect(releaseUnpaid(manager, o.id, 'Just in case')).rejects.toThrow('Nothing is owed on this order, so it doesn’t need releasing.');
  });
});
