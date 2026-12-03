// Read-side helpers for the storefront and portal pages: what checkout can offer, an order as the
// customer sees it and a customer's orders.

import { and, asc, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { companies } from '@/modules/customers/schema';
import { SETTINGS } from '@/lib/settings/defaults';
import { settings } from '@/modules/platform/schema';
import type { CustomerSession } from '@/modules/portal/auth';
import { companyAddresses, customerAccounts } from '@/modules/portal/schema';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { buyerOf } from './checkout';
import { portalLocationId } from './pricing';
import { customisationJobs, deliveryDockets, deliveryZones, pickupSlots, returns } from './schema';

export async function settingText(tx: Tx, key: string, fallback = '') {
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return typeof r?.value === 'string' ? r.value : fallback;
}

/** The bank details customers pay to, from the same Invoices settings the pro forma and invoice PDFs print, so
 *  the account name can't differ between them (29 Nov test, low: "Branditall Lda." vs "Mr. Loriku Unipessoal Lda."). */
export async function bankTransferText(tx: Tx) {
  const get = (k: string) => settingText(tx, k, String(SETTINGS[k as keyof typeof SETTINGS]?.default ?? ''));
  const [bank, name, no] = await Promise.all([get('document_bank_name'), get('document_bank_account_name'), get('document_bank_account_no')]);
  const short = bank.match(/\(([^)]+)\)\s*$/)?.[1] ?? bank;
  return [short, name && `account name ${name}`, no && `account no. ${no}`].filter(Boolean).join(', ') + '. Put your order number in the reference.';
}

/** The language a customer record reads: the company's, else the account's (null for a guest). For the portal's
 *  language (29 Nov round 2, R2-L7). */
export async function recordLanguage(tx: Tx, r: { companyId: number | null; accountId: number | null }) {
  if (r.companyId) {
    const [c] = await tx.select({ language: companies.language }).from(companies).where(eq(companies.id, r.companyId));
    if (c) return c.language;
  }
  if (r.accountId) {
    const [a] = await tx.select({ language: customerAccounts.language }).from(customerAccounts).where(eq(customerAccounts.id, r.accountId));
    if (a) return a.language;
  }
  return null;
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
      bankDetails: await bankTransferText(tx),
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
  return { order: o, lines, payments: pays, dockets, jobs, returns: rets, slot: slot[0] ?? null, bankDetails: await bankTransferText(tx), language: await recordLanguage(tx, o) };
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

/** The company's saved delivery addresses, shown on the account page. */
export async function companyAddressList(companyId: number) {
  return withOrg((tx) => tx.select().from(companyAddresses).where(and(eq(companyAddresses.companyId, companyId), eq(companyAddresses.active, true))).orderBy(asc(companyAddresses.label)));
}

/** `waitingStock`: everything on the order is still on back order (the list and the order page agree, QA loop 2026-12-03, W5-11). */
export const ORDER_STATE = (o: { status: string; approval: string; fulfilmentStatus: string; paymentStatus: string; paymentMethod: string | null; depositDueCents: number; paidCents: number; totalCents: number }, waitingStock = false) => {
  if (o.status === 'cancelled') return 'Cancelled';
  if (o.status === 'completed') return 'Completed';
  if (o.approval === 'buyer') return 'Waiting for your company’s approval';
  if (o.approval === 'staff') return 'Waiting for us to check your account';
  if (o.fulfilmentStatus === 'ready') return 'Ready to collect';
  if (o.fulfilmentStatus === 'partially_fulfilled') return 'Partly sent';
  if (o.fulfilmentStatus === 'fulfilled') return 'On its way';
  if (o.paymentMethod === 'bank_transfer' && o.paidCents < (o.depositDueCents || o.totalCents)) return o.depositDueCents ? 'Waiting for your deposit' : 'Waiting for your transfer';
  return waitingStock ? 'Waiting for stock' : 'Being prepared';
};

/** The orders (of these) whose every line is still on back order (QA loop 2026-12-03, W5-11). */
export async function ordersWaitingStock(orderIds: number[]) {
  if (!orderIds.length) return new Set<number>();
  const rows = await withOrg((tx) => tx.select({ orderId: orderLines.orderId, quantity: orderLines.quantity, backordered: orderLines.backordered }).from(orderLines).where(inArray(orderLines.orderId, orderIds)));
  const all = new Map<number, boolean>();
  for (const r of rows) all.set(r.orderId, (all.get(r.orderId) ?? true) && r.backordered >= r.quantity);
  return new Set([...all].filter(([, w]) => w).map(([id]) => id));
}

