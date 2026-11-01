import { and, asc, eq, gte } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied, type Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { depositFor } from '@/modules/orders/checkout';
import { depositRules, pickupSlots } from '@/modules/orders/schema';
import { generateSlots, resetJoinCode, saveDepositRules, saveZone, setSchoolItem, setSlotCapacity, SetupError } from '@/modules/orders/setup';
import { locations } from '@/modules/platform/schema';
import { schoolItems } from '@/modules/portal/schema';
import { ORG, seededActor, uid } from './helpers';

// Back-office setup for the portal: zones, pickup slots, deposit rules and school shops.

let owner: Actor, cashier: Actor;
let shop: number;
let savedRules: (typeof depositRules.$inferSelect)[] = [];

beforeAll(async () => {
  [owner, cashier] = await Promise.all([seededActor('owner'), seededActor('cashier')]);
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `S${uid().slice(0, 4).toUpperCase()}-01`, name: 'Setup test shop', type: 'shop' }).returning({ id: locations.id }), ORG);
  savedRules = await withOrg((tx) => tx.select().from(depositRules).orderBy(asc(depositRules.position)), ORG);
});

afterAll(async () => {
  await withOrg(async (tx) => {
    await tx.delete(depositRules);
    if (savedRules.length) await tx.insert(depositRules).values(savedRules);
  }, ORG);
});

describe('setup', () => {
  it('keeps an area in one active zone only', async () => {
    const area = `Area ${uid()}`;
    await saveZone(owner, { name: 'Zone one', areas: [area], feeCents: 300, freeFromCents: null, days: [1, 3, 5], active: true });
    await expect(saveZone(owner, { name: 'Zone two', areas: [area.toUpperCase()], feeCents: 500, freeFromCents: null, days: [2], active: true })).rejects.toThrow(/already in Zone one/);
    await expect(saveZone(cashier, { name: 'No', areas: ['x'], feeCents: 0, freeFromCents: null, days: [1], active: true })).rejects.toBeInstanceOf(PermissionDenied);
  });

  it('makes pickup slots in Dili time, once, and keeps capacity above bookings', async () => {
    // 2027-03-01 is a Monday
    const plan = { locationId: shop, from: '2027-03-01', to: '2027-03-07', weekdays: [1, 6], startTime: '09:00', endTime: '12:00', minutes: 60, capacity: 4 };
    expect(await generateSlots(owner, plan)).toBe(6); // Monday and Saturday, three slots each
    expect(await generateSlots(owner, plan)).toBe(0); // existing slots are left alone
    const slots = await withOrg((tx) => tx.select().from(pickupSlots).where(and(eq(pickupSlots.locationId, shop), gte(pickupSlots.startsAt, new Date('2027-03-01T00:00:00Z')))).orderBy(asc(pickupSlots.startsAt)), ORG);
    expect(slots[0].startsAt.toISOString()).toBe('2027-03-01T00:00:00.000Z'); // 09:00 in Dili (UTC+9)
    await withOrg((tx) => tx.update(pickupSlots).set({ booked: 3 }).where(eq(pickupSlots.id, slots[0].id)), ORG);
    await expect(setSlotCapacity(owner, slots[0].id, 2)).rejects.toThrow(/3 orders/);
    await setSlotCapacity(owner, slots[0].id, 3);
    await expect(generateSlots(owner, { ...plan, endTime: '08:00' })).rejects.toBeInstanceOf(SetupError);
  });

  it('applies the first matching deposit rule', async () => {
    await saveDepositRules(owner, [
      { accountType: 'school', minCents: 0, maxCents: null, kind: 'none', value: 0 },
      { accountType: 'any', minCents: 0, maxCents: 50_000, kind: 'none', value: 0 },
      { accountType: 'any', minCents: 50_000, maxCents: null, kind: 'percent', value: 30 },
    ]);
    await withOrg(async (tx) => {
      expect((await depositFor(tx, 'individual', 20_000)).cents).toBe(0);
      expect((await depositFor(tx, 'individual', 100_000)).cents).toBe(30_000);
      expect((await depositFor(tx, 'school', 100_000)).cents).toBe(0);
    }, ORG);
    await expect(saveDepositRules(owner, [{ accountType: 'any', minCents: 0, maxCents: null, kind: 'percent', value: 120 }])).rejects.toThrow(/between 1 and 100/);
  });

  it('gives a school a join code and its own items', async () => {
    const [school] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `SC-${uid()}`, name: 'Setup test school', type: 'school' }).returning(), ORG);
    const code = await resetJoinCode(owner, school.id);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await resetJoinCode(owner, school.id)).not.toBe(code);
    const [{ v }] = await withOrg((tx) => tx.select({ v: variants.id }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(products.status, 'active')).limit(1), ORG);
    await expect(setSchoolItem(owner, school.id, { variantId: v, priceCents: 1500, nameMaxChars: 12, service: null, active: true })).rejects.toThrow(/how names are added/);
    await setSchoolItem(owner, school.id, { variantId: v, priceCents: 1500, nameMaxChars: 12, service: 'embroidery', active: true });
    await setSchoolItem(owner, school.id, { variantId: v, priceCents: 1400, nameMaxChars: null, service: 'embroidery', active: true });
    const [item] = await withOrg((tx) => tx.select().from(schoolItems).where(eq(schoolItems.companyId, school.id)), ORG);
    expect(item).toMatchObject({ priceCents: 1400, nameMaxChars: null, service: null });
  });
});
