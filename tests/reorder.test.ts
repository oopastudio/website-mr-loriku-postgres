import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied, type Actor } from '@/lib/permissions';
import { stockItems } from '@/modules/inventory/schema';
import { locations } from '@/modules/platform/schema';
import { acceptSuggestion, dismissSuggestion, refreshSuggestions, suggest } from '@/modules/purchasing/reorder';
import { reorderSuggestions, stockRules } from '@/modules/purchasing/schema';
import { createSupplier, setSupplierItem, settingNumber } from '@/modules/purchasing/service';
import { orderLines, orders } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// M7: reorder suggestions from sales, lead time, safety days and case pack.

let owner: Actor, logistics: Actor, cashier: Actor;
let shop: number, item: number;
let setup: { lookback: number; safety: number; cover: number };

async function sell(units: number) {
  await withOrg(async (tx) => {
    const [o] = await tx.insert(orders).values({ organisationId: ORG, number: `RT-${uid()}`, clientId: randomUUID(), createdAt: new Date(), channel: 'till', locationId: shop, subtotalCents: units * 1000, totalCents: units * 1000, status: 'completed' }).returning({ id: orders.id });
    await tx.insert(orderLines).values({ organisationId: ORG, orderId: o.id, position: 1, stockItemId: item, title: 'Reorder test item', quantity: units, unitPriceCents: 1000, totalCents: units * 1000 });
  }, ORG);
}
const row = () => withOrg(async (tx) => (await tx.select().from(reorderSuggestions).where(and(eq(reorderSuggestions.stockItemId, item), eq(reorderSuggestions.locationId, shop))))[0], ORG);
const refresh = () => withOrg((tx) => refreshSuggestions(tx, ORG), ORG);

beforeAll(async () => {
  [owner, logistics, cashier] = await Promise.all((['owner', 'logistics', 'cashier'] as const).map(seededActor));
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `R${uid().slice(0, 4).toUpperCase()}-01`, name: 'Reorder test shop', type: 'shop' }).returning({ id: locations.id }), ORG);
  [{ id: item }] = await withOrg((tx) => tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.tracked, true)).limit(1).offset(55), ORG);
  const supplier = await createSupplier(owner, { name: `Reorder supplier ${uid()}`, country: 'ID', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 30 });
  await setSupplierItem(owner, supplier.id, { stockItemId: item, casePack: 6, minOrder: 6, leadTimeDays: 10, preferred: true });
  setup = await withOrg(async (tx) => ({ lookback: await settingNumber(tx, 'reorder_lookback_days', 90), safety: await settingNumber(tx, 'reorder_safety_days', 7), cover: await settingNumber(tx, 'reorder_cover_days', 30) }), ORG);
});

describe('reorder arithmetic', () => {
  it('covers lead time plus safety, then adds cover days rounded up to the case pack', () => {
    expect(suggest({ unitsSold: 90, days: 90, leadTimeDays: 14, safetyDays: 7, coverDays: 30, casePack: 1 })).toEqual({ perDay: 1, min: 21, max: 51 });
    expect(suggest({ unitsSold: 90, days: 90, leadTimeDays: 14, safetyDays: 7, coverDays: 30, casePack: 12 }).max).toBe(60);
    // A slow seller still gets a minimum of 1 and a maximum above it
    expect(suggest({ unitsSold: 1, days: 90, leadTimeDays: 14, safetyDays: 7, coverDays: 30, casePack: 1 })).toMatchObject({ min: 1, max: 2 });
  });
});

describe('reorder suggestions', () => {
  it('suggests levels from sales and the preferred supplier’s lead time', async () => {
    await sell(45);
    await refresh();
    const r = await row();
    // No ledger history at the new shop, so the whole look-back window counts
    const expected = suggest({ unitsSold: 45, days: setup.lookback, leadTimeDays: 10, safetyDays: setup.safety, coverDays: setup.cover, casePack: 6 });
    expect(r).toMatchObject({ status: 'open', unitsSold: 45, leadTimeDays: 10, currentMin: null, suggestedMin: expected.min, suggestedMax: expected.max });
    expect(r.suggestedMax % 6).toBe(0);
  });

  it('keeps a dismissed suggestion dismissed until its numbers change', async () => {
    await expect(dismissSuggestion(cashier, (await row()).id)).rejects.toBeInstanceOf(PermissionDenied);
    await dismissSuggestion(logistics, (await row()).id);
    await refresh();
    expect((await row()).status).toBe('dismissed');
    await sell(200);
    await refresh();
    expect((await row()).status).toBe('open');
  });

  it('accepting writes the stock rule, with the figures the person chose', async () => {
    const r = await row();
    await acceptSuggestion(logistics, r.id, { minQty: r.suggestedMin + 1, maxQty: r.suggestedMax + 6 });
    const [rule] = await withOrg((tx) => tx.select().from(stockRules).where(and(eq(stockRules.stockItemId, item), eq(stockRules.locationId, shop))), ORG);
    expect(rule).toMatchObject({ minQty: r.suggestedMin + 1, maxQty: r.suggestedMax + 6 });
    expect((await row()).status).toBe('accepted');
    await expect(acceptSuggestion(logistics, r.id)).rejects.toThrow(/already been decided/);
  });
});
