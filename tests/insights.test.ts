import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { locations } from '@/modules/platform/schema';
import { byChannel, change, salesSeries, topProducts, totals } from '@/modules/reporting/insights';
import { refreshSalesDaily } from '@/modules/reporting/summaries';
import { orderLines, orders } from '@/modules/sales/schema';
import { ORG, uid } from './helpers';

// M7: the advanced dashboard's figures, on sales at a shop of their own.

let shop: number, variantId: number, stockItemId: number;
const to = addDays(diliDay(), -1);
const from = addDays(to, -29);

async function sale(daysAgo: number, input: { qty: number; price: number; cost: number; discount?: number; channel?: string }) {
  await withOrg(async (tx) => {
    const at = new Date(Date.now() - daysAgo * 86_400_000);
    const total = input.qty * input.price - (input.discount ?? 0);
    const [o] = await tx.insert(orders).values({ organisationId: ORG, number: `IN-${uid()}`, clientId: randomUUID(), createdAt: at, channel: input.channel ?? 'till', locationId: shop, subtotalCents: total, totalCents: total, status: 'completed' }).returning({ id: orders.id });
    await tx.insert(orderLines).values({ organisationId: ORG, orderId: o.id, position: 1, variantId, stockItemId, title: 'Insights test', quantity: input.qty, unitPriceCents: input.price, discountCents: input.discount ?? 0, costCents: input.cost, totalCents: total });
  }, ORG);
}

beforeAll(async () => {
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `I${uid().slice(0, 4).toUpperCase()}-01`, name: 'Insights test shop', type: 'shop' }).returning({ id: locations.id }), ORG);
  [{ variantId, stockItemId }] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id }).from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).limit(1).offset(70), ORG);
  await sale(3, { qty: 2, price: 1500, cost: 1600, discount: 200 }); // net 2800, cost 1600
  await sale(10, { qty: 1, price: 4000, cost: 0, channel: 'portal' }); // net 4000, no cost recorded
  await sale(40, { qty: 1, price: 1000, cost: 500 }); // previous period
  await withOrg((tx) => refreshSalesDaily(tx, ORG, addDays(to, -70)), ORG);
});

describe('insights', () => {
  it('totals the period, with profit on costed lines only', async () => {
    const t = await withOrg((tx) => totals(tx, { from, to, locationId: shop }), ORG);
    expect(t).toMatchObject({ net: 6800, cost: 1600, uncovered: 4000, profit: 1200, orders: 2, units: 3, aov: 3400 });
    expect(t.margin).toBeCloseTo(1200 / 2800, 6);
    const before = await withOrg((tx) => totals(tx, { from: addDays(from, -30), to: addDays(from, -1), locationId: shop }), ORG);
    expect(before.net).toBe(1000);
    expect(change(t.net, before.net)).toBeCloseTo(5.8, 6);
    expect(change(5, 0)).toBeNull();
  });

  it('fills every day in a short range and sums to the period total', async () => {
    const s = await withOrg((tx) => salesSeries(tx, { from, to, locationId: shop }), ORG);
    expect(s.unit).toBe('day');
    expect(s.points).toHaveLength(30);
    expect(s.points.reduce((a, p) => a + p.net, 0)).toBe(6800);
    const weeks = await withOrg((tx) => salesSeries(tx, { from: addDays(to, -89), to, locationId: shop }), ORG);
    expect(weeks.unit).toBe('week');
    expect(weeks.points.reduce((a, p) => a + p.net, 0)).toBe(7800);
  });

  it('splits by channel and ranks products', async () => {
    const ch = await withOrg((tx) => byChannel(tx, { from, to, locationId: shop }), ORG);
    expect(ch).toEqual([{ channel: 'portal', orders: 1, net: 4000 }, { channel: 'till', orders: 1, net: 2800 }]);
    const [top] = await withOrg((tx) => topProducts(tx, { from, to, locationId: shop }), ORG);
    expect(top).toMatchObject({ units: 3, net: 6800 });
    expect(top.margin).toBeCloseTo((2800 - 1600) / 2800, 6);
  });
});
