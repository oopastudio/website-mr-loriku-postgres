import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { outbox } from '@/lib/outbox/schema';
import type { Actor } from '@/lib/permissions';
import { notifications } from '@/modules/approvals/schema';
import { staffWithRoles } from '@/modules/approvals/service';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { areaOf, placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { createDocket } from '@/modules/orders/fulfilment';
import { createQuote, customerQuotes, openQuoteLink, quoteByToken, RESEND_REPLY, resendQuoteLinks, sendQuote } from '@/modules/orders/quotes';
import { deliveryZones } from '@/modules/orders/schema';
import { locations, settings } from '@/modules/platform/schema';
import { requestCode, resolveCustomerSession, verifyCode, type CustomerSession } from '@/modules/portal/auth';
import { CHANGE_SENT, requestDetailsChange } from '@/modules/portal/change-requests';
import { companyAddresses, priceListItems, priceLists } from '@/modules/portal/schema';
import { mySpecialPrices, proposeSpecialPrice } from '@/modules/portal/special-prices';
import { orderLines, orders } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// Customer features (Han, 3 Dec 2026): getting a quote link again, change requests for details, "My special
// prices", and a delivery address and area required at checkout, with the area saved on the order.

let owner: Actor, manager: Actor, logistics: Actor;
let shopCode: string, variantA: number, priceA: number;
const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const lastOutboxId = () => withOrg(async (tx) => (await tx.select({ n: sql<number>`coalesce(max(${outbox.id}), 0)`.mapWith(Number) }).from(outbox))[0].n, ORG);
const emailsTo = (to: string, afterId: number) => withOrg(async (tx) => (await tx.select().from(outbox).where(and(eq(outbox.topic, 'email.send'), gt(outbox.id, afterId))))
  .filter((r) => (r.payload as { to?: string }).to === to), ORG);

async function signedIn(): Promise<CustomerSession> {
  const e = `cf-${uid()}@test.invalid`;
  const { code } = await requestCode(e);
  const r = await verifyCode(e, code, { name: 'Feature Test' });
  if (!r.ok) throw new Error('sign in failed');
  return (await resolveCustomerSession(r.token))!;
}

beforeAll(async () => {
  [owner, manager, logistics] = await Promise.all((['owner', 'manager', 'logistics'] as const).map(seededActor));
  shopCode = `F${uid().slice(0, 4).toUpperCase()}-01`;
  const [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: shopCode, name: 'Customer features shop', type: 'shop' }).returning(), ORG);
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shopCode }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: shopCode } }), ORG);
  const [r] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(40), ORG);
  variantA = r.v; priceA = r.price ?? Math.round(Number(r.dollars) * 100);
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: r.si, expiresOn: null });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: r.si, locationId: shop, lotId: lot.id, deltas: { available: 20 } }]);
  }, ORG);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('getting a quote link again', () => {
  it('a matching email gets one new link; another email gets nothing; both see the same reply', async () => {
    const email = `quote-${uid()}@test.invalid`;
    const q = await createQuote(manager, { customerName: 'Link Test', customerEmail: email, lines: [{ variantId: variantA, title: 'x', quantity: 1, unitPriceCents: priceA }] });
    const { path: first } = await sendQuote(manager, q.id);
    const since = await lastOutboxId();

    const hit = await resendQuoteLinks(email.toUpperCase(), null, { ip: `10.${uid()}` });
    const stranger = `nobody-${uid()}@test.invalid`;
    const miss = await resendQuoteLinks(stranger, null, { ip: `10.${uid()}` });
    expect(hit.message).toBe(RESEND_REPLY);
    expect(miss.message).toBe(hit.message);
    expect(hit.sent).toBe(1);
    expect(miss.sent).toBe(0);
    expect(await emailsTo(stranger, since)).toHaveLength(0);
    const sent = await emailsTo(email, since);
    expect(sent).toHaveLength(1);
    const link = (sent[0].payload as { params: { link: string; number: string } }).params;
    expect(link.number).toBe(q.number);
    // The new link opens the quote; the first one stops working (only one link is kept)
    expect((await quoteByToken(link.link.replace('/quote/', '')))?.quote.id).toBe(q.id);
    expect(await quoteByToken(first.replace('/quote/', ''))).toBeNull();
    // A wrong quote number sends nothing, with the same reply
    expect(await resendQuoteLinks(email, 'QT-99-99999', { ip: `10.${uid()}` })).toEqual({ message: RESEND_REPLY, sent: 0 });
  });

  it('is rate-limited per email', async () => {
    const email = `limit-${uid()}@test.invalid`;
    for (let i = 0; i < 3; i++) await resendQuoteLinks(email, null, { ip: `10.${uid()}` });
    await expect(resendQuoteLinks(email, null, { ip: `10.${uid()}` })).rejects.toThrow(/several times/);
  });

  it('lists a signed-in customer’s quotes by email, and opens one with a fresh link', async () => {
    const s = await signedIn();
    const q = await createQuote(manager, { customerName: 'Account Test', customerEmail: s.account.email!, lines: [{ variantId: variantA, title: 'x', quantity: 2, unitPriceCents: priceA }] });
    const who = { accountId: s.account.id, email: s.account.email, companyId: null };
    expect(await customerQuotes(who)).toHaveLength(0); // a draft isn't shown
    await sendQuote(manager, q.id);
    const list = await customerQuotes(who);
    expect(list.map((x) => x.number)).toEqual([q.number]);
    const { path } = await openQuoteLink(who, q.id);
    expect((await quoteByToken(path.replace('/quote/', '')))?.quote.id).toBe(q.id);
    const other = await signedIn();
    await expect(openQuoteLink({ accountId: other.account.id, email: other.account.email, companyId: null }, q.id)).rejects.toThrow(/couldn’t find/);
  });
});

describe('change requests', () => {
  it('needs a reason, notifies the Owner and Managers with the details, and sends once per form', async () => {
    const s = await signedIn();
    await expect(requestDetailsChange(s, { field: 'phone', value: '7723 4567', reason: ' ' })).rejects.toThrow(/why/);
    await expect(requestDetailsChange(s, { field: 'shoe_size', value: '42', reason: 'x' })).rejects.toThrow(/Choose what/);
    const since = new Date(Date.now() - 1000);
    const key = randomUUID();
    const input = { field: 'phone', value: '7723 4567', reason: 'New number since November' };
    const [a, b] = [await requestDetailsChange(s, input, { key }), await requestDetailsChange(s, input, { key })];
    expect(a.message).toBe(CHANGE_SENT);
    expect(b).toEqual(a);
    const staff = await withOrg((tx) => staffWithRoles(tx, ['owner', 'manager']), ORG);
    const rows = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.type, 'account.change_request'), eq(notifications.refId, String(s.account.id)), gt(notifications.createdAt, since))), ORG);
    expect(rows).toHaveLength(staff.length); // one each: the second submit sent nothing
    expect(rows[0].title).toContain('Phone');
    expect(rows[0].body).toContain('7723 4567');
    expect(rows[0].body).toContain('New number since November');
    expect(rows[0].body).toContain(s.account.code);
  });
});

describe('my special prices', () => {
  it('lists the account’s special prices and price-list prices, with the shop price', async () => {
    const [p1, p2] = await withOrg((tx) => tx.select({ p: products.id, v: variants.id, cents: variants.priceCents, dollars: variants.price, title: products.title }).from(variants).innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(products.status, 'active'), sql`coalesce(${variants.priceCents}, ${variants.price} * 100) >= 2000`, sql`(select count(*) from ${variants} v2 where v2.product_id = ${products.id}) = 1`)).limit(2), ORG);
    const shop = (r: typeof p1) => r.cents ?? Math.round(Number(r.dollars) * 100);
    const company = await withOrg(async (tx) => {
      const [{ id: listId }] = await tx.insert(priceLists).values({ organisationId: ORG, name: `CF list ${uid()}` }).returning();
      await tx.insert(priceListItems).values({ organisationId: ORG, priceListId: listId, variantId: p2.v, minQty: 1, priceCents: shop(p2) - 100 });
      const [{ id }] = await tx.insert(companies).values({ organisationId: ORG, code: `T-${uid()}`.slice(0, 20), name: `Prices Test ${uid()}`, type: 'business', status: 'approved', priceListId: listId }).returning();
      return { id, listId };
    }, ORG);
    const buyer = { accountType: 'business', companyId: company.id, priceListId: company.listId };
    expect((await mySpecialPrices(buyer)).map((r) => r.variantId)).toEqual([p2.v]);
    await proposeSpecialPrice(manager, { target: { companyId: company.id }, productId: p1.p, priceCents: shop(p1) - 300 });
    const rows = await mySpecialPrices(buyer);
    expect(rows.find((r) => r.productId === p1.p)).toMatchObject({ cents: shop(p1) - 300, shopCents: shop(p1), variantId: null });
    expect(rows.find((r) => r.productId === p2.p)).toMatchObject({ cents: shop(p2) - 100, shopCents: shop(p2), variantId: p2.v });
    expect(await mySpecialPrices({ accountType: 'individual', companyId: null, priceListId: null })).toEqual([]);
  });
});

describe('delivery address and area at checkout', () => {
  const area = `Bairo ${uid()}`;
  beforeAll(async () => {
    await withOrg((tx) => tx.insert(deliveryZones).values({ organisationId: ORG, name: 'CF zone', areas: [area], feeCents: 300, freeFromCents: null }), ORG);
  });
  // The test zone doesn't stay in the checkout's area list
  afterAll(() => withOrg((tx) => tx.update(deliveryZones).set({ active: false }).where(sql`${deliveryZones.areas} @> ${JSON.stringify([area])}::jsonb`), ORG));
  const checkout = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({ clientId: randomUUID(), lines: [{ variantId: variantA, quantity: 1 }], fulfilment: 'delivery', paymentMethod: 'bank_transfer', name: 'Area Test', phone: phone(), email: `a-${uid()}@test.invalid`, ...over });

  it('refuses a delivery without an address or an area', async () => {
    await expect(placeOrder(null, checkout({ area }))).rejects.toThrow(/delivery address/);
    await expect(placeOrder(null, checkout({ area, deliveryAddress: 'Dili' }))).rejects.toThrow(/full delivery address/);
    await expect(placeOrder(null, checkout({ deliveryAddress: 'Rua de Kaikoli 12, blue gate' }))).rejects.toThrow(/area/);
  });

  it('saves the area with the order, and the docket shows it', async () => {
    const { order } = await placeOrder(null, checkout({ deliveryAddress: 'Rua de Kaikoli 12, blue gate', area: area.toUpperCase() }));
    expect(order.deliveryAddress).toBe(`Rua de Kaikoli 12, blue gate\nArea: ${area}`);
    expect(areaOf(order.deliveryAddress)).toBe(area);
    const [l] = await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)), ORG);
    await withOrg((tx) => tx.update(orders).set({ paidCents: order.totalCents, paymentStatus: 'paid' }).where(eq(orders.id, order.id)), ORG); // paid, so it may go out
    const d = await createDocket(logistics, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 1 }] });
    expect(areaOf(d.deliveryAddress)).toBe(area);
  });

  it('a saved address fills the address and area, and must be the customer’s own', async () => {
    const s = await signedIn();
    const other = await signedIn();
    const [{ id: mine }, { id: theirs }] = await withOrg(async (tx) => [
      (await tx.insert(companyAddresses).values({ organisationId: ORG, accountId: s.account.id, label: 'Home', address: 'Rua Saved 7, Comoro', area }).returning())[0],
      (await tx.insert(companyAddresses).values({ organisationId: ORG, accountId: other.account.id, label: 'Home', address: 'Rua Other 9, Becora', area }).returning())[0],
    ], ORG);
    await expect(placeOrder(s, checkout({ addressId: theirs }))).rejects.toThrow(/saved addresses/);
    const { order } = await placeOrder(s, checkout({ addressId: mine }));
    expect(order.deliveryAddress).toBe(`Rua Saved 7, Comoro\nArea: ${area}`);
  });
});
