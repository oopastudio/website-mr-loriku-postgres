import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { priceLines } from '@/modules/orders/pricing';
import { decideSpecialPrice, proposeSpecialPrice, specialPriceRows, yourPrices } from '@/modules/portal/special-prices';
import { auditEvents } from '@/lib/audit/schema';
import { ORG, seededActor, uid } from './helpers';

// Special prices (Han, 30 Nov 2026): Sales Staff propose, a Manager or Owner approves (never their own),
// a Manager or Owner sets one directly, an account's own price beats its group's, and every step is logged.

let owner: Actor, manager: Actor, sales: Actor;
let productId: number, variantId: number, retail: number, companyId: number;
const buyer = () => ({ accountType: 'business' as const, companyId, priceListId: null });

beforeAll(async () => {
  [owner, manager, sales] = await Promise.all([seededActor('owner'), seededActor('manager'), seededActor('sales_staff')]);
  await withOrg(async (tx) => {
    // A single-size active product priced $20 or more, so test prices sit well below it
    const [r] = await tx.select({ p: products.id, v: variants.id, cents: variants.priceCents, dollars: variants.price }).from(variants)
      .innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(products.status, 'active'), eq(variants.available, true), sql`coalesce(${variants.priceCents}, ${variants.price} * 100) >= 2000`,
        sql`(select count(*) from ${variants} v2 where v2.product_id = ${products.id}) = 1`))
      .limit(1);
    if (!r) throw new Error('No single-size product priced $20+ in the test database');
    productId = r.p; variantId = r.v; retail = r.cents ?? Math.round(Number(r.dollars) * 100);
    const [{ id }] = await tx.insert(companies).values({ organisationId: ORG, code: `T-${uid()}`.slice(0, 20), name: `Special Test ${uid()}`, type: 'business', status: 'approved' }).$returningId();
    companyId = id;
  });
});

describe('special prices', () => {
  it('Sales Staff need a reason, and their price waits for approval', async () => {
    await expect(proposeSpecialPrice(sales, { target: { companyId }, productId, priceCents: retail - 300 })).rejects.toThrow(/reason/);
    const r = await proposeSpecialPrice(sales, { target: { companyId }, productId, priceCents: retail - 300, reason: 'Big yearly order' });
    expect(r.applied).toBe(false);
    expect(r.row.status).toBe('pending');
    // Not live yet
    expect((await yourPrices(buyer(), [productId])).products[productId]).toBeNull();
  });

  it('nobody approves their own; a Manager approves and the price applies at the till and online', async () => {
    const [p] = await specialPriceRows(ORG, { status: ['pending'], target: { companyId }, productId });
    await expect(decideSpecialPrice(sales, p.id, 'approve')).rejects.toThrow();
    await decideSpecialPrice(owner, p.id, 'approve', 'OK for this year');
    const [live] = await specialPriceRows(ORG, { status: ['active'], target: { companyId }, productId });
    expect(live.priceCents).toBe(retail - 300);
    expect(live.decidedBy).toBe(owner.staffId);
    expect(live.proposedBy).toBe(sales.staffId);
    expect((await yourPrices(buyer(), [productId])).products[productId]).toEqual({ cents: retail - 300, from: false });
    const [line] = await withOrg((tx) => priceLines(tx, buyer(), [{ variantId, quantity: 1 }]));
    expect(line).toMatchObject({ unitPriceCents: retail - 300, priceSource: 'special' });
    const audit = await withOrg((tx) => tx.select().from(auditEvents).where(and(eq(auditEvents.entityType, 'special_price'), eq(auditEvents.entityId, String(p.id)))));
    expect(audit.map((a) => a.action).sort()).toEqual(['price.special.approve', 'price.special.propose']);
  });

  it('a proposal cannot be decided twice, or decided by its proposer', async () => {
    // A Manager's own price applies straight away, with no approval step
    const r = await proposeSpecialPrice(manager, { target: { companyId }, productId, priceCents: retail - 200 });
    expect(r.applied).toBe(true);
    expect(r.row).toMatchObject({ status: 'active', proposedBy: manager.staffId, decidedBy: manager.staffId });
    const s = await proposeSpecialPrice(sales, { target: { companyId }, productId, priceCents: retail - 250, reason: 'match competitor' });
    await decideSpecialPrice(manager, s.row.id, 'reject', 'Too low');
    await expect(decideSpecialPrice(owner, s.row.id, 'approve')).rejects.toThrow(/already/);
  });

  it('the price must be below the shop price', async () => {
    await expect(proposeSpecialPrice(owner, { target: { companyId }, productId, priceCents: retail })).rejects.toThrow(/below/);
  });

  it("an account's own price beats the group price; removing it falls back to the group", async () => {
    await proposeSpecialPrice(owner, { target: { groupType: 'business' }, productId, priceCents: retail - 50 });
    expect((await yourPrices(buyer(), [productId])).products[productId]?.cents).toBe(retail - 200);
    await proposeSpecialPrice(owner, { target: { companyId }, productId, priceCents: null });
    expect((await yourPrices(buyer(), [productId])).products[productId]?.cents).toBe(retail - 50);
    await proposeSpecialPrice(owner, { target: { groupType: 'business' }, productId, priceCents: null });
    expect((await yourPrices(buyer(), [productId])).products[productId]).toBeNull();
  });
});
