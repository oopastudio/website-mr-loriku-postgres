// Read-side helpers for the storefront and portal pages: what checkout can offer, an order as the
// customer sees it, a customer's orders and a school's shop.

import { and, asc, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { products, productImages, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { settings } from '@/modules/platform/schema';
import type { CustomerSession } from '@/modules/portal/auth';
import { companyAddresses, companyUsers, customerAccounts, schoolItems } from '@/modules/portal/schema';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { buyerOf } from './checkout';
import { portalLocationId, stockBadges } from './pricing';
import { customisationJobs, deliveryDockets, deliveryZones, pickupSlots, returns } from './schema';

export async function settingText(tx: Tx, key: string, fallback = '') {
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return typeof r?.value === 'string' ? r.value : fallback;
}

/** Pickup times, delivery areas, payment methods and saved addresses for the checkout form. */
export async function checkoutOptions(session: CustomerSession | null) {
  return withOrg(async (tx) => {
    const loc = await portalLocationId(tx).catch(() => null);
    const slots = loc ? await tx.select().from(pickupSlots).where(and(eq(pickupSlots.locationId, loc), gt(pickupSlots.startsAt, new Date(Date.now() + 2 * 3600_000)), lt(pickupSlots.startsAt, new Date(Date.now() + 14 * 86_400_000)), sql`${pickupSlots.booked} < ${pickupSlots.capacity}`)).orderBy(asc(pickupSlots.startsAt)).limit(60) : [];
    const zones = await tx.select().from(deliveryZones).where(eq(deliveryZones.active, true)).orderBy(asc(deliveryZones.name));
    const buyer = buyerOf(session);
    let terms = false;
    if (buyer.companyId) {
      const [c] = await tx.select().from(companies).where(eq(companies.id, buyer.companyId));
      terms = !!c && c.creditLimitCents > 0;
    }
    const addresses = session ? await tx.select().from(companyAddresses).where(and(eq(companyAddresses.active, true), session.company && session.companyUser ? eq(companyAddresses.companyId, session.company.id) : eq(companyAddresses.accountId, session.account.id))) : [];
    return {
      slots: slots.map((s) => ({ id: s.id, startsAt: s.startsAt.toISOString(), endsAt: s.endsAt.toISOString(), left: s.capacity - s.booked })),
      zones: zones.map((z) => ({ id: z.id, name: z.name, areas: z.areas, feeCents: z.feeCents, freeFromCents: z.freeFromCents })),
      terms,
      bankDetails: await settingText(tx, 'bank_transfer_details'),
      addresses: addresses.filter((a) => !session?.companyUser?.addressIds?.length || session.companyUser.addressIds.includes(a.id)).map((a) => ({ id: a.id, label: a.label, address: a.address, area: a.area })),
    };
  });
}

/** Everything a customer sees about one order. */
export async function orderView(tx: Tx, orderId: number) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!o) return null;
  const [lines, pays, dockets, jobs, rets, slot] = await Promise.all([
    tx.select().from(orderLines).where(eq(orderLines.orderId, o.id)).orderBy(asc(orderLines.position)),
    tx.select().from(payments).where(eq(payments.orderId, o.id)).orderBy(asc(payments.id)),
    tx.select().from(deliveryDockets).where(eq(deliveryDockets.orderId, o.id)).orderBy(asc(deliveryDockets.id)),
    tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, o.id)),
    tx.select().from(returns).where(eq(returns.orderId, o.id)).orderBy(desc(returns.id)),
    o.pickupSlotId ? tx.select().from(pickupSlots).where(eq(pickupSlots.id, o.pickupSlotId)) : Promise.resolve([]),
  ]);
  return { order: o, lines, payments: pays, dockets, jobs, returns: rets, slot: slot[0] ?? null, bankDetails: await settingText(tx, 'bank_transfer_details') };
}

/** The orders a customer may see: their own, or (company users) the company's. */
export async function customerOrders(session: CustomerSession, limit = 50) {
  return withOrg((tx) => tx.select().from(orders)
    .where(session.companyUser && session.company ? eq(orders.companyId, session.company.id) : eq(orders.accountId, session.account.id))
    .orderBy(desc(orders.createdAt)).limit(limit));
}

export function canSeeOrder(session: CustomerSession, o: { accountId: number | null; companyId: number | null }) {
  if (o.accountId === session.account.id) return true;
  return !!session.companyUser && !!session.company && o.companyId === session.company.id;
}

/** The company's users and addresses, for the buyer admin. */
export async function companyPeople(companyId: number) {
  return withOrg(async (tx) => ({
    users: await tx.select({ cu: companyUsers, name: customerAccounts.name, email: customerAccounts.email, status: customerAccounts.status }).from(companyUsers).innerJoin(customerAccounts, eq(customerAccounts.id, companyUsers.accountId)).where(eq(companyUsers.companyId, companyId)).orderBy(asc(customerAccounts.name)),
    addresses: await tx.select().from(companyAddresses).where(and(eq(companyAddresses.companyId, companyId), eq(companyAddresses.active, true))).orderBy(asc(companyAddresses.label)),
  }));
}

/** A school's shop: only its items, at its prices, with the name limit, image and stock badge. */
export async function schoolShop(schoolId: number) {
  return withOrg(async (tx) => {
    const [school] = await tx.select().from(companies).where(and(eq(companies.id, schoolId), eq(companies.type, 'school')));
    if (!school) return null;
    const items = await tx.select({ si: schoolItems, v: variants, p: { id: products.id, handle: products.handle, title: products.title } }).from(schoolItems)
      .innerJoin(variants, eq(variants.id, schoolItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(schoolItems.companyId, schoolId), eq(schoolItems.active, true), eq(products.status, 'active'))).orderBy(asc(products.title), asc(variants.position));
    const productIds = [...new Set(items.map((i) => i.p.id))];
    const images = productIds.length ? await tx.select({ productId: productImages.productId, src: productImages.src, position: productImages.position }).from(productImages).where(inArray(productImages.productId, productIds)).orderBy(asc(productImages.position)) : [];
    const badges = await stockBadges(tx, items.map((i) => i.v.id)).catch(() => new Map());
    return {
      school,
      items: items.map((i) => ({
        variantId: i.v.id, productHandle: i.p.handle, productTitle: i.p.title, variantTitle: i.v.title === 'Default Title' ? null : i.v.title, sku: i.v.sku,
        priceCents: i.si.priceCents, nameMaxChars: i.si.nameMaxChars, image: images.find((x) => x.productId === i.p.id)?.src ?? null, badge: badges.get(i.v.id) ?? 'back_order',
      })),
    };
  });
}

/** Orders waiting for the buyer admin. */
export async function waitingForBuyer(companyId: number) {
  return withOrg((tx) => tx.select().from(orders).where(and(eq(orders.companyId, companyId), eq(orders.approval, 'buyer'), eq(orders.status, 'open'))).orderBy(asc(orders.createdAt)));
}

export const ORDER_STATE = (o: { status: string; approval: string; fulfilmentStatus: string; paymentStatus: string; paymentMethod: string | null; depositDueCents: number; paidCents: number; totalCents: number }) => {
  if (o.status === 'cancelled') return 'Cancelled';
  if (o.status === 'completed') return 'Completed';
  if (o.approval === 'buyer') return 'Waiting for your company’s approval';
  if (o.approval === 'staff') return 'Waiting for us to check your account';
  if (o.fulfilmentStatus === 'ready') return 'Ready to collect';
  if (o.fulfilmentStatus === 'partially_fulfilled') return 'Partly sent';
  if (o.fulfilmentStatus === 'fulfilled') return 'On its way';
  if (o.paymentMethod === 'bank_transfer' && o.paidCents < (o.depositDueCents || o.totalCents)) return o.depositDueCents ? 'Waiting for your deposit' : 'Waiting for your transfer';
  return 'Being prepared';
};

