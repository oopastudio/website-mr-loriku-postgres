// Portal and staff-placed orders (spec sections 5, 6 and 12): checkout, staff approval, stock
// commitment, back orders and special orders, deposits, pickup slots and handover by code.
//
// Stock: an order commits stock when it is placed (or when its approval comes through), earliest-expiry
// lot first. Units the shop doesn't have become a back order, filled oldest order first as stock arrives
// (receipts and transfers call allocateBackorders). Staff can turn a back-ordered line into a special
// order, which adds it to a draft purchase order for the preferred supplier.

import { randomInt } from 'node:crypto';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { lotPickOrder } from '@/modules/inventory/picking';
import { writeAudit } from '@/lib/audit';
import { currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { consumeApproval, notify, staffWithRoles } from '@/modules/approvals/service';
import { balanceOf, holdState, openOnAccountCents } from '@/modules/customers/service';
import { companies } from '@/modules/customers/schema';
import { applyMovement } from '@/modules/inventory/service';
import { lotLevels, lots } from '@/modules/inventory/schema';
import { normalisePhone, type CustomerSession } from '@/modules/portal/auth';
import { companyAddresses } from '@/modules/portal/schema';
import { poLines, purchaseOrders, supplierItems, suppliers } from '@/modules/purchasing/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { orderLines, orders, payments, type Order } from '@/modules/sales/schema';
import { evaluatePromotions, redeemPromotions } from './promotions';
import { GUEST, portalLocationId, priceLines, type Buyer } from './pricing';
import { customisationJobs, deliveryZones, depositRules, pickupSlots, quotes } from './schema';
import { initialJobStatus } from './jobs';
import { unpaidBlock } from './unpaid';
import { checkLogosOnFile, createEmbroideryJobs, embroideryGroups, EmbroideryError, type EmbroideryRef, type SavedLogoMap } from './embroidery';
import { addLogo, ownerOf, savedLogos } from '@/modules/portal/logos';
import { serviceVariants } from '@/lib/embroidery';

export class OrderError extends Error {
  readonly status = 400;
  constructor(message: string, public field?: string) { super(message); }
}
const fail = (m: string, field?: string): never => { throw new OrderError(m, field); };

export const PAYMENT_METHODS = { bank_transfer: 'Bank transfer', pay_at_pickup: 'Pay when you collect', terms: 'On account (invoice)' } as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export type CheckoutLine = { variantId: number; quantity: number; names?: string[] | null; embroidery?: EmbroideryRef | null };
export type CheckoutInput = {
  clientId: string;
  lines: CheckoutLine[];
  fulfilment: 'pickup' | 'delivery';
  pickupSlotId?: number | null;
  addressId?: number | null;
  deliveryAddress?: string | null;
  area?: string | null;
  paymentMethod: PaymentMethod;
  codes?: string[];
  clientPo?: string | null;
  note?: string | null;
  name: string;
  phone: string;
  email?: string | null;
  language?: string;
  quoteId?: number | null;
  tenderId?: number | null;
};

/** Who is buying, from the portal session (or a guest). */
export function buyerOf(s: CustomerSession | null): Buyer {
  if (!s) return GUEST;
  const c = s.company;
  if (s.companyUser && c && c.status === 'approved') return { accountType: c.type as Buyer['accountType'], companyId: c.id, priceListId: c.priceListId };
  return { accountType: s.account.type as Buyer['accountType'], companyId: null, priceListId: null };
}

/** The delivery zone for an area, and its fee for an order of `value` cents. */
export async function deliveryQuote(tx: Tx, area: string | null | undefined, value: number) {
  const a = (area ?? '').trim().toLowerCase();
  if (!a) return null;
  const zones = await tx.select().from(deliveryZones).where(eq(deliveryZones.active, true));
  const z = zones.find((x) => x.areas.some((y) => y.trim().toLowerCase() === a));
  if (!z) return null;
  return { zone: z, feeCents: z.freeFromCents != null && value >= z.freeFromCents ? 0 : z.feeCents };
}

/** The delivery area goes in the address text as a last line "Area: Bairo Pite", as orders have no area column
 *  (Han, 3 Dec 2026, QA W5-12: the docket couldn't show the area). */
export const AREA_PREFIX = 'Area: ';
const stripArea = (address: string) => address.split('\n').filter((l) => !l.trim().startsWith(AREA_PREFIX.trim())).join('\n').trim();
export const withArea = (address: string, area: string) => `${stripArea(address)}\n${AREA_PREFIX}${area.trim()}`;
/** The area saved in an order's address, or null. */
export const areaOf = (address: string | null | undefined) => address?.split('\n').map((l) => l.trim()).find((l) => l.startsWith(AREA_PREFIX))?.slice(AREA_PREFIX.length).trim() || null;

/** The deposit an order needs, from the first matching rule. */
export async function depositFor(tx: Tx, accountType: string, totalCents: number) {
  const rules = await tx.select().from(depositRules).orderBy(asc(depositRules.position));
  const r = rules.find((x) => (x.accountType === 'any' || x.accountType === accountType) && totalCents >= x.minCents && (x.maxCents == null || totalCents <= x.maxCents));
  if (!r || r.kind === 'none') return { ruleId: r?.id ?? null, cents: 0 };
  const cents = r.kind === 'percent' ? Math.round((totalCents * r.value) / 100) : Math.min(totalCents, r.value);
  return { ruleId: r.id, cents };
}

// ---- Stock ----

/** Lots with stock at a location, earliest expiry first, for up to `qty` units (never more than there is). */
export async function takeLots(tx: Tx, stockItemId: number, locationId: number, qty: number) {
  const rows = await tx.select({ lotId: lotLevels.lotId, available: lotLevels.available }).from(lotLevels).innerJoin(lots, eq(lots.id, lotLevels.lotId))
    .where(and(eq(lotLevels.stockItemId, stockItemId), eq(lotLevels.locationId, locationId), gt(lotLevels.available, 0)))
    .orderBy(...lotPickOrder()); // unexpired first, expired last (29 Nov test, R2-M12)
  const used: { lotId: number; quantity: number }[] = [];
  let left = qty;
  for (const r of rows) {
    if (left <= 0) break;
    const take = Math.min(left, r.available);
    used.push({ lotId: r.lotId, quantity: take });
    left -= take;
  }
  return used;
}

const mergeLots = (a: { lotId: number; quantity: number }[] | null, b: { lotId: number; quantity: number }[]) => {
  const out = (a ?? []).map((x) => ({ ...x }));
  for (const u of b) { const e = out.find((x) => x.lotId === u.lotId); if (e) e.quantity += u.quantity; else out.push({ ...u }); }
  return out.filter((x) => x.quantity > 0);
};

/** Commits what it can for the order's lines that still wait; the rest stays (or becomes) back-ordered. */
export async function commitOrder(tx: Tx, order: Order, staffId: number | null) {
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)).orderBy(asc(orderLines.position));
  const moves: Parameters<typeof applyMovement>[2] = [];
  for (const l of lines) {
    if (!l.stockItemId) continue;
    const want = l.quantity - l.committed - l.fulfilled - l.returned;
    if (want <= 0) continue;
    const used = await takeLots(tx, l.stockItemId, order.locationId, want);
    const got = used.reduce((n, u) => n + u.quantity, 0);
    for (const u of used) moves.push({ stockItemId: l.stockItemId, locationId: order.locationId, lotId: u.lotId, deltas: { available: -u.quantity, committed: u.quantity } });
    await tx.update(orderLines).set({ committed: l.committed + got, backordered: want - got, lots: mergeLots(l.lots, used) }).where(eq(orderLines.id, l.id));
  }
  if (moves.length) await applyMovement(tx, { organisationId: order.organisationId, reason: 'order_placed', staffId, refType: 'order', refId: order.number }, moves);
}

/** Gives committed stock back (cancelled order or line). */
async function releaseOrder(tx: Tx, order: Order, staffId: number | null, reason: 'order_cancelled' = 'order_cancelled') {
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, order.id));
  const moves: Parameters<typeof applyMovement>[2] = [];
  for (const l of lines) {
    // A line waiting on back order has nothing set aside but still needs its back-order count cleared, or a
    // cancelled order keeps saying "on back order"
    if (!l.committed && !l.backordered) continue;
    if (!l.stockItemId || !l.committed) {
      await tx.update(orderLines).set({ backordered: 0 }).where(eq(orderLines.id, l.id));
      continue;
    }
    for (const u of l.lots ?? []) moves.push({ stockItemId: l.stockItemId, locationId: order.locationId, lotId: u.lotId, deltas: { committed: -u.quantity, available: u.quantity } });
    await tx.update(orderLines).set({ committed: 0, backordered: 0, lots: [] }).where(eq(orderLines.id, l.id));
  }
  if (moves.length) await applyMovement(tx, { organisationId: order.organisationId, reason, staffId, refType: 'order', refId: order.number }, moves);
}

/**
 * Called after stock arrives at a location: fills back-ordered lines for that item, oldest order first,
 * and tells the customer when their order is complete.
 */
export async function allocateBackorders(tx: Tx, organisationId: number, stockItemId: number, locationId: number) {
  const waiting = await tx.select({ l: orderLines, o: orders }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(eq(orderLines.stockItemId, stockItemId), gt(orderLines.backordered, 0), eq(orders.locationId, locationId), eq(orders.status, 'open'), eq(orders.approval, 'none')))
    .orderBy(asc(orders.createdAt), asc(orderLines.id));
  for (const { l, o } of waiting) {
    const used = await takeLots(tx, stockItemId, locationId, l.backordered);
    const got = used.reduce((n, u) => n + u.quantity, 0);
    if (!got) break;
    await applyMovement(tx, { organisationId, reason: 'order_placed', refType: 'order', refId: o.number, note: 'Back order filled' }, used.map((u) => ({ stockItemId, locationId, lotId: u.lotId, deltas: { available: -u.quantity, committed: u.quantity } })));
    await tx.update(orderLines).set({ committed: l.committed + got, backordered: l.backordered - got, lots: mergeLots(l.lots, used) }).where(eq(orderLines.id, l.id));
    const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(orderLines).where(and(eq(orderLines.orderId, o.id), gt(orderLines.backordered, 0)));
    if (!n) {
      if (o.customerEmail) await enqueue(tx, organisationId, 'email.send', { to: o.customerEmail, template: 'backorder_arrived', params: { number: o.number } });
      await notify(tx, organisationId, await staffWithRoles(tx, ['manager', 'sales_staff'], o.locationId), { type: 'order.stock_arrived', title: `${o.number}: everything is in stock now`, href: `/staff/orders/${o.id}`, refType: 'order', refId: o.id });
    }
  }
}

// ---- Previewing the totals ----

/**
 * What the order will cost before it's placed: the buyer's own prices and any promotion, worked out the same way
 * as placeOrder but without writing anything (QA loop 2026-12-03, L1 S-5: the checkout showed shop prices and no
 * promotion, so the placed total came out lower than the one the customer agreed to).
 */
export async function previewTotals(session: CustomerSession | null, input: { lines: { variantId: number; quantity: number }[]; codes?: string[] }) {
  const lines = input.lines.filter((l) => Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= 9999);
  if (!lines.length) return { subtotalCents: 0, discountCents: 0, promotions: [] as string[], errors: [] as string[] };
  const buyer = buyerOf(session);
  return withOrg(async (tx) => {
    const priced = await priceLines(tx, buyer, lines);
    const svc = serviceVariants();
    const isService = (variantId: number) => svc.logo.has(variantId) || svc.setup.has(variantId) || svc.text.has(variantId);
    const promo = await evaluatePromotions(tx, { lines: priced.filter((p) => !isService(p.variantId)), codes: input.codes ?? [], accountType: buyer.accountType, accountId: session?.account.id, channel: 'portal' });
    return {
      subtotalCents: priced.reduce((n, p) => n + p.quantity * p.unitPriceCents, 0),
      discountCents: promo.discountCents,
      promotions: promo.applied.map((a) => a.code ?? a.name),
      errors: (input.codes ?? []).length ? promo.errors : [],
    };
  });
}

// ---- Placing an order ----

/**
 * Each line's share of the promotions (pure; exported for tests). A promotion's discount goes on the lines it
 * covers (its variantIds), in proportion to what is left of their value, the last covered line taking the
 * rounding; service lines never take any. Whatever can't fit on the covered lines (stacked offers on the same
 * items) goes on the other goods, so the lines still add up to the order (QA loop 2026-12-03, W5-1).
 */
export function spreadDiscounts(lines: { variantId: number; valueCents: number; service: boolean }[], applied: { discountCents: number; variantIds: number[] }[]) {
  const off = lines.map(() => 0);
  const room = (i: number) => lines[i].valueCents - off[i];
  const goods = lines.map((l, i) => (l.service ? -1 : i)).filter((i) => i >= 0);
  for (const a of applied) {
    const covered = goods.filter((i) => a.variantIds.includes(lines[i].variantId));
    const on = covered.length ? covered : goods;
    const base = on.reduce((n, i) => n + room(i), 0);
    let left = a.discountCents;
    on.forEach((i, k) => {
      const share = Math.min(room(i), k === on.length - 1 ? left : Math.min(left, Math.round((a.discountCents * room(i)) / Math.max(1, base))));
      off[i] += share;
      left -= share;
    });
    for (const i of [...on, ...goods]) {
      if (left <= 0) break;
      const share = Math.min(room(i), left);
      off[i] += share;
      left -= share;
    }
  }
  return off;
}

/** Places a portal order (customer session or guest) or an order a staff member takes for a customer. Idempotent on clientId. */
export async function placeOrder(session: CustomerSession | null, input: CheckoutInput, opts: { staff?: Actor; ip?: string | null } = {}) {
  const phone = normalisePhone(input.phone) ?? fail('Enter a phone number like 7723 4567.', 'phone');
  if (!input.name.trim()) fail('Enter your name.', 'name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email?.trim() ?? '')) fail('Enter an email address like name@example.com. We send your order updates there.', 'email');
  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length) fail('Your cart is empty.');
  if (lines.some((l) => !Number.isInteger(l.quantity))) fail('Quantities are whole numbers.');
  // Says what to do instead of a wrong reason (QA loop 2026-12-03, L1 S-6)
  if (lines.some((l) => l.quantity > 9999)) fail('You can order up to 9,999 of one item online. For more, ask us for a quote.');
  if (!(input.paymentMethod in PAYMENT_METHODS)) fail('Choose how you will pay.', 'paymentMethod');
  if (opts.staff) requirePermission(opts.staff, 'sale.create');
  const buyer = buyerOf(session);
  const orgId = session?.account.organisationId ?? opts.staff?.organisationId ?? currentOrgId();

  return withOrg(async (tx) => {
    const [dup] = await tx.select().from(orders).where(eq(orders.clientId, input.clientId));
    if (dup) return { order: dup, duplicate: true };

    // Prices, names and promotions
    const priced = await priceLines(tx, buyer, lines);
    priced.forEach((p, i) => {
      const names = (lines[i].names ?? []).map((n) => n.trim()).filter(Boolean);
      if (!names.length) return;
      if (p.nameMaxChars == null) fail(`${p.title} can’t be personalised.`);
      if (names.length > p.quantity) fail(`${p.title}: one name per item (${p.quantity}).`);
      if (names.some((n) => n.length > p.nameMaxChars!)) fail(`${p.title}: names can be up to ${p.nameMaxChars} characters.`);
      lines[i].names = names;
    });
    // Embroidery groups from the /embroidery flow: checked against the priced lines, one job each below
    let embGroups: ReturnType<typeof embroideryGroups> = [];
    try {
      // (Han, 4 Dec 2026) the signed-in customer's saved logos, for logos picked from their account
      const saved: SavedLogoMap = new Map(session && !opts.staff ? (await savedLogos(tx, ownerOf(session))).map((l) => [l.id, { path: l.path, setUp: l.setUp }]) : []);
      embGroups = embroideryGroups(lines, saved);
      // (Han, 3 Dec 2026: a logo from an earlier order, with no setup fee, only for a signed-in customer with an earlier embroidery job)
      if (!opts.staff) await checkLogosOnFile(tx, session?.account.id, embGroups);
    } catch (e) { if (e instanceof EmbroideryError) fail(e.message); throw e; }
    const subtotal = priced.reduce((n, p) => n + p.quantity * p.unitPriceCents, 0);
    // Embroidery service lines (logo, setup, text) never take a promotion (Han, 3 Dec 2026: no discounts on embroidery)
    const svc = serviceVariants();
    const isService = (variantId: number) => svc.logo.has(variantId) || svc.setup.has(variantId) || svc.text.has(variantId);
    const promo = await evaluatePromotions(tx, { lines: priced.filter((p) => !isService(p.variantId)), codes: input.codes ?? [], accountType: buyer.accountType, accountId: session?.account.id, phone, channel: opts.staff ? 'staff' : 'portal' });
    if (promo.errors.length && (input.codes ?? []).length) fail(promo.errors[0], 'codes');

    // Fulfilment
    const locationId = await portalLocationId(tx);
    let feeCents = 0, zoneId: number | null = null, deliveryAddress: string | null = null;
    if (input.fulfilment === 'delivery') {
      // (Han, 3 Dec 2026: a delivery needs a full address and an area; a saved address fills in what is left
      // blank, and must be the buyer's own. The area is saved in the address text, so the docket shows it.)
      const [saved] = input.addressId ? await tx.select().from(companyAddresses).where(and(eq(companyAddresses.id, input.addressId), eq(companyAddresses.active, true))) : [];
      if (input.addressId && (!saved || !(buyer.companyId != null ? saved.companyId === buyer.companyId : session && saved.accountId === session.account.id))) fail('Choose one of your saved addresses, or type the address.', 'addressId');
      const typed = stripArea(input.deliveryAddress?.trim() || saved?.address || '');
      if (!typed) fail('Enter the delivery address.', 'deliveryAddress');
      if (typed.length < 8) fail('Enter the full delivery address: street or landmark, and the building.', 'deliveryAddress');
      const area = input.area?.trim() || saved?.area || '';
      if (!area) fail('Choose your area.', 'area');
      const q = await deliveryQuote(tx, area, subtotal - promo.discountCents) ?? fail('We don’t deliver to that area yet. Choose pickup, or WhatsApp us.', 'area');
      deliveryAddress = withArea(typed, q.zone.areas.find((x) => x.trim().toLowerCase() === area.toLowerCase())?.trim() ?? area);
      feeCents = q.feeCents;
      zoneId = q.zone.id;
    } else if (input.pickupSlotId) {
      const [slot] = await tx.select().from(pickupSlots).where(eq(pickupSlots.id, input.pickupSlotId)).for('update');
      if (!slot || slot.endsAt < new Date()) fail('That pickup time has passed. Choose another.', 'pickupSlotId');
      if (slot.booked >= slot.capacity) fail('That pickup time is full. Choose another.', 'pickupSlotId');
      await tx.update(pickupSlots).set({ booked: slot.booked + 1 }).where(eq(pickupSlots.id, slot.id));
    }

    const taxRate = await settingNumber(tx, 'sales_tax_rate_percent', 0);
    const net = subtotal - promo.discountCents;
    const tax = Math.round((net * taxRate) / 100);
    const total = net + tax + feeCents;
    const deposit = input.paymentMethod === 'terms' ? { ruleId: null, cents: 0 } : await depositFor(tx, buyer.accountType, total);

    // Payment method and approval
    let approval: Order['approval'] = 'none';
    let overLimit = false;
    if (input.paymentMethod === 'terms') {
      if (!buyer.companyId) fail('Paying on account is for approved business accounts.', 'paymentMethod');
      const [c] = await tx.select().from(companies).where(eq(companies.id, buyer.companyId!));
      if (c.creditLimitCents <= 0) fail('Your account doesn’t have payment terms. Choose bank transfer.', 'paymentMethod');
      const hold = await holdState(tx, c);
      if (c.onHold || hold.held) approval = 'staff';
      // Over the limit with what is invoiced, what open orders on account will add, and this order: it waits for
      // the Owner or Accountant, like a held account (QA loop 2026-12-03, W5-2)
      else if ((await balanceOf(tx, c.id)) + (await openOnAccountCents(tx, c.id)) + total > c.creditLimitCents) { approval = 'staff'; overLimit = true; }
    }
    const cu = session?.companyUser;
    if (cu?.addressIds?.length && input.addressId && !cu.addressIds.includes(input.addressId)) fail('You can order only for your own branch.', 'addressId');

    const { number } = await allocate(tx, orgId, 'order');
    const pickupCode = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const [{ id: orderId }] = await tx.insert(orders).values({
      organisationId: orgId, clientId: input.clientId, number, channel: opts.staff ? 'staff' : 'portal', locationId, staffId: opts.staff?.staffId ?? null,
      customerName: input.name.trim(), customerPhone: phone, customerEmail: input.email!.trim().toLowerCase(), accountId: session?.account.id ?? null, companyId: buyer.companyId,
      addressId: input.addressId ?? null, clientPo: input.clientPo?.trim() || null, quoteId: input.quoteId ?? null, tenderId: input.tenderId ?? null, approval, paymentMethod: input.paymentMethod,
      fulfilment: input.fulfilment, pickupSlotId: input.fulfilment === 'pickup' ? input.pickupSlotId ?? null : null, pickupCode, deliveryZoneId: zoneId, deliveryAddress, deliveryFeeCents: feeCents,
      depositDueCents: deposit.cents, depositRuleId: deposit.ruleId, promotionCodes: promo.applied.filter((a) => a.code).map((a) => a.code!), language: 'en', // English only for customers (Han, 4 Dec 2026)
      subtotalCents: subtotal, discountCents: promo.discountCents, taxCents: tax, totalCents: total, note: input.note?.trim() || null, createdAt: new Date(),
      ...(total === 0 ? { paymentStatus: 'paid' } : {}), // nothing to pay is paid (QA loop 2026-12-03, B5-6)
    }).$returningId();
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));

    // Lines, with each promotion's discount spread over the lines it covers, in proportion to their value: a
    // "buy 3 polos" offer sits on the polos, not on the shorts beside them (QA loop 2026-12-03, W5-1)
    const offs = spreadDiscounts(priced.map((p) => ({ variantId: p.variantId, valueCents: p.quantity * p.unitPriceCents, service: isService(p.variantId) })), promo.applied);
    const lineIds = await tx.insert(orderLines).values(priced.map((p, i) => {
      const value = p.quantity * p.unitPriceCents;
      const off = offs[i];
      return {
        organisationId: orgId, orderId: order.id, position: i + 1, variantId: p.variantId, stockItemId: p.tracked ? p.stockItemId : null, title: p.title, sku: p.sku, quantity: p.quantity,
        unitPriceCents: p.unitPriceCents, listPriceCents: p.listPriceCents, discountCents: off, totalCents: value - off, costCents: p.avgCostCents,
        names: lines[i].names?.length ? lines[i].names : null, service: lines[i].names?.length ? p.service ?? 'embroidery' : null,
      };
    })).$returningId();
    const inserted = await tx.select().from(orderLines).where(inArray(orderLines.id, lineIds.map((r) => r.id))).orderBy(asc(orderLines.id));
    // A personalised line is still a stock line: the garment is committed, the names make a job

    if (approval === 'none') await commitOrder(tx, order, opts.staff?.staffId ?? null);

    // Customisation: one job per order for the named items. Names-only jobs start approved; a logo job would start
    // waiting for artwork and a proof (initialJobStatus, 29 Nov test, R2-M10)
    const named = inserted.filter((l, i) => lines[i].names?.length);
    if (named.length) {
      const { number: jobNo } = await allocate(tx, orgId, 'job');
      const service = priced[inserted.indexOf(named[0])].service ?? 'embroidery';
      const [job] = await tx.insert(customisationJobs).values({ organisationId: orgId, number: jobNo, orderId: order.id, service, status: initialJobStatus({ names: true }), placement: 'Name', colours: null }).$returningId();
      await tx.update(orderLines).set({ jobId: job.id }).where(inArray(orderLines.id, named.map((l) => l.id)));
      await notify(tx, orgId, await staffWithRoles(tx, ['manager', 'logistics'], locationId), { type: 'job.new', title: `${jobNo}: names to ${service === 'printing' ? 'print' : 'embroider'} for ${number}`, href: `/staff/customisation`, refType: 'job', refId: job.id });
    }

    if (embGroups.length) await createEmbroideryJobs(tx, { orgId, orderId: order.id, number, locationId, note: order.note }, embGroups, inserted.map((l) => l.id));
    // (Han, 4 Dec 2026) a logo a signed-in customer uploads with an order is saved on their account, not set up until staff say so
    if (session && !opts.staff) {
      const owner = ownerOf(session);
      for (const l of embGroups.flatMap((g) => g.job.logos)) if (l.source === 'upload' && l.file) await addLogo(tx, orgId, owner, { name: `Logo from ${number}`, file: l.file.split('/').pop()!, addedBy: 'order' }).catch(() => null);
    }

    // Bank transfer: a payment waits for the bank statement (the deposit first, when one is due). A $0.00 order
    // has nothing to wait for: a $0 transfer could never be matched (QA loop 2026-12-03, B5-6)
    if (input.paymentMethod === 'bank_transfer' && total > 0) {
      await tx.insert(payments).values({ organisationId: orgId, orderId: order.id, method: 'bank_transfer', kind: deposit.cents ? 'deposit' : 'payment', amountCents: deposit.cents || total, status: 'awaiting', reference: number, staffId: opts.staff?.staffId ?? null, createdAt: new Date() });
    }
    if (promo.applied.length) await redeemPromotions(tx, orgId, order.id, promo.applied, { accountId: session?.account.id, phone });
    if (input.quoteId) await tx.update(quotes).set({ status: 'converted', orderId: order.id, decidedAt: new Date() }).where(eq(quotes.id, input.quoteId));

    await enqueue(tx, orgId, 'email.send', { to: order.customerEmail, template: 'order_received', params: { number, total: (total / 100).toFixed(2), method: input.paymentMethod, deposit: (deposit.cents / 100).toFixed(2) } });
    await notify(tx, orgId, await staffWithRoles(tx, approval === 'staff' ? ['owner', 'accountant'] : ['manager', 'sales_staff'], locationId), {
      type: approval === 'staff' ? 'order.credit_hold' : 'order.new', title: approval === 'staff' ? (overLimit ? `${number} waits: it takes the account over its credit limit` /* (W5-2) */ : `${number} waits: the account is on credit hold`) : `New ${opts.staff ? 'staff' : 'website'} order ${number}`,
      body: `${input.name.trim()} · $${(total / 100).toFixed(2)}`, href: `/staff/orders/${order.id}`, refType: 'order', refId: order.id,
    });
    await writeAudit(tx, { organisationId: orgId, action: 'order.place', actorStaffId: opts.staff?.staffId ?? null, locationId, entityType: 'order', entityId: order.id, after: { number, total, approval, method: input.paymentMethod, account: session?.account.code }, ip: opts.ip });
    return { order, duplicate: false };
  }, orgId);
}

/** After a transfer is matched (finance) or a payment recorded: tells the team the order can go ahead. */
export async function afterOrderPaid(tx: Tx, organisationId: number, orderId: number) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!o || o.status !== 'open') return;
  const paidEnough = o.paidCents >= (o.depositDueCents || o.totalCents);
  if (!paidEnough) return;
  await notify(tx, organisationId, await staffWithRoles(tx, ['manager', 'logistics'], o.locationId), { type: 'order.paid', title: `${o.number} is paid${o.paidCents < o.totalCents ? ' (deposit)' : ''}: ready to pack`, href: `/staff/orders/${o.id}`, refType: 'order', refId: o.id });
}

// ---- Approval ----

/** The Owner or Accountant lets an order on a held account go ahead (credit.release), or cancels it. */
export async function staffDecision(actor: Actor, orderId: number, decision: 'approve' | 'reject', note?: string) {
  requirePermission(actor, 'credit.release');
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o) return fail('Order not found.');
    if (o.approval !== 'staff') fail('This order isn’t waiting for approval.');
    if (decision === 'reject') {
      await tx.update(orders).set({ approval: 'rejected', status: 'cancelled', cancelledAt: new Date() }).where(eq(orders.id, o.id));
      await cancelSideEffects(tx, o, actor.staffId);
    } else {
      await tx.update(orders).set({ approval: 'none' }).where(eq(orders.id, o.id));
      await commitOrder(tx, { ...o, approval: 'none' }, actor.staffId);
    }
    if (o.customerEmail) await enqueue(tx, o.organisationId, 'email.send', { to: o.customerEmail, template: decision === 'approve' ? 'order_approved' : 'order_declined', params: { number: o.number, note: note ?? '' } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: `order.staff_${decision}`, actorStaffId: actor.staffId, entityType: 'order', entityId: o.id, after: { note } });
    return decision;
  }, actor.organisationId);
}

// ---- Cancelling ----

async function cancelSideEffects(tx: Tx, o: Order, staffId: number | null) {
  await releaseOrder(tx, o, staffId);
  if (o.pickupSlotId) await tx.update(pickupSlots).set({ booked: sql`greatest(${pickupSlots.booked} - 1, 0)` }).where(eq(pickupSlots.id, o.pickupSlotId));
  await tx.update(payments).set({ status: 'refunded' }).where(and(eq(payments.orderId, o.id), eq(payments.status, 'awaiting')));
  await tx.update(customisationJobs).set({ status: 'cancelled' }).where(and(eq(customisationJobs.orderId, o.id), sql`${customisationJobs.status} not in ('done','cancelled')`));
}

/** Cancels an order nothing has been handed over from. Customers may cancel their own until it is packed. */
export async function cancelOrder(who: { staff: Actor } | { customer: CustomerSession }, orderId: number, reason: string) {
  if ('staff' in who) requirePermission(who.staff, 'order.manage');
  const orgId = 'staff' in who ? who.staff.organisationId : who.customer.account.organisationId;
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o || ('customer' in who && o.accountId !== who.customer.account.id)) return fail('Order not found.');
    if (o.status !== 'open') fail(`This order is already ${o.status}.`);
    if (o.channel === 'till') fail('Till sales are voided at the till.');
    if ('customer' in who && ['ready', 'partially_fulfilled', 'fulfilled'].includes(o.fulfilmentStatus)) fail('This order is already packed. WhatsApp us to change it.');
    const [{ n }] = await tx.select({ n: sql<number>`coalesce(sum(${orderLines.fulfilled}), 0)`.mapWith(Number) }).from(orderLines).where(eq(orderLines.orderId, o.id));
    if (n > 0) fail('Part of this order has been handed over. Use a return instead.');
    await tx.update(orders).set({ status: 'cancelled', cancelledAt: new Date(), note: `${o.note ? `${o.note}\n` : ''}Cancelled: ${reason}` }).where(eq(orders.id, o.id));
    const staffId = 'staff' in who ? who.staff.staffId : null;
    await cancelSideEffects(tx, o, staffId);
    if (o.paidCents > 0) await notify(tx, orgId, await staffWithRoles(tx, ['owner', 'accountant']), { type: 'order.refund_due', title: `${o.number} was cancelled after $${(o.paidCents / 100).toFixed(2)} was paid: refund due`, href: `/staff/orders/${o.id}`, refType: 'order', refId: o.id });
    if (o.customerEmail) await enqueue(tx, orgId, 'email.send', { to: o.customerEmail, template: 'order_cancelled', params: { number: o.number } });
    await writeAudit(tx, { organisationId: orgId, action: 'order.cancel', actorStaffId: staffId, entityType: 'order', entityId: o.id, after: { reason, by: 'customer' in who ? who.customer.account.code : 'staff' } });
  }, orgId);
}

// ---- Deposits ----

/** Changes or waives the deposit (deposit.change: Owner and Manager; Cashier and Sales Staff with approval). */
export async function changeDeposit(actor: Actor, orderId: number, cents: number, approvalId?: number | null) {
  const d = requirePermission(actor, 'deposit.change');
  // The field is in dollars; say what is wrong (QA loop 2026-12-03, B4-17)
  if (!Number.isInteger(cents)) fail('Enter the deposit like 12.50. Enter 0 to waive it.');
  if (cents < 0) fail('The deposit can’t be negative. Enter 0 to waive it.');
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o || o.status !== 'open') return fail('Only an open order’s deposit can change.');
    if (cents > o.totalCents) fail('The deposit can’t be more than the order.');
    if (d.outcome === 'approval') {
      if (!approvalId) fail('Your role needs a Manager’s approval to change a deposit. Ask for one first.');
      const a = await consumeApproval(tx, actor.organisationId, approvalId!, { type: 'deposit_change', refType: 'order', refId: String(o.id), staffId: actor.staffId });
      // The approval is for one deposit amount, not any change
      if (a.approvedAmountCents != null && a.approvedAmountCents !== cents) fail(`The approval is for a deposit of $${(a.approvedAmountCents / 100).toFixed(2)}.`);
    }
    await tx.update(orders).set({ depositDueCents: cents }).where(eq(orders.id, o.id));
    // An awaiting transfer for the old deposit follows the new amount
    const [p] = await tx.select().from(payments).where(and(eq(payments.orderId, o.id), eq(payments.status, 'awaiting'), eq(payments.kind, 'deposit')));
    if (p) await tx.update(payments).set({ amountCents: cents || o.totalCents - o.paidCents, kind: cents ? 'deposit' : 'payment' }).where(eq(payments.id, p.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'order.deposit_change', actorStaffId: actor.staffId, entityType: 'order', entityId: o.id, before: { depositDueCents: o.depositDueCents }, after: { depositDueCents: cents, approvalId } });
  }, actor.organisationId);
}

// ---- Pickup ----

/** Everything is committed and packed: the customer gets the pickup code by email. */
export async function markReady(actor: Actor, orderId: number) {
  requirePermission(actor, 'order.pick_pack_dispatch');
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o || o.status !== 'open') return fail('Only an open order can be made ready.');
    if (o.approval !== 'none') fail('This order is still waiting for approval.');
    if (o.fulfilment !== 'pickup') fail('Delivery orders go out on a delivery docket.');
    const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
    if (lines.some((l) => l.backordered > 0)) fail('Some items are still on back order.');
    const jobs = await tx.select({ status: customisationJobs.status }).from(customisationJobs).where(eq(customisationJobs.orderId, o.id));
    if (jobs.some((j) => !['done', 'cancelled'].includes(j.status))) fail('The customisation isn’t finished yet.');
    const code = o.pickupCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    await tx.update(orders).set({ fulfilmentStatus: 'ready', pickupCode: code }).where(eq(orders.id, o.id));
    const holdDays = await settingNumber(tx, 'pickup_hold_days', 7);
    if (o.customerEmail) await enqueue(tx, o.organisationId, 'email.send', { to: o.customerEmail, template: 'order_ready', params: { number: o.number, code, days: holdDays, due: ((o.totalCents - o.paidCents) / 100).toFixed(2) } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'order.ready', actorStaffId: actor.staffId, entityType: 'order', entityId: o.id });
  }, actor.organisationId);
}

export type HandoverPayment = { method: 'cash' | 'bank_transfer' | 'wallet' | 'store_credit'; amountCents: number; tender?: string; reference?: string; cashSessionId?: number | null };

/** The customer collects: the code (or staff check of ID) releases the goods; anything still owed is paid first. */
export async function handOver(actor: Actor, orderId: number, input: { code: string; payment?: HandoverPayment | null }) {
  requirePermission(actor, 'sale.create');
  return withOrg(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o || o.status !== 'open') return fail('Only an open order can be handed over.');
    if (o.fulfilmentStatus !== 'ready') fail('Mark the order ready first.');
    if (!o.pickupCode || input.code.trim() !== o.pickupCode) fail('That code doesn’t match this order.', 'code');
    let paid = o.paidCents;
    const owed = o.paymentMethod === 'terms' ? 0 : o.totalCents - paid;
    if (input.payment?.amountCents) {
      if (input.payment.amountCents > owed) fail(`Only $${(owed / 100).toFixed(2)} is owed.`);
      await tx.insert(payments).values({ organisationId: o.organisationId, orderId: o.id, method: input.payment.method, tender: input.payment.tender ?? null, amountCents: input.payment.amountCents, reference: input.payment.reference ?? null, status: 'captured', cashSessionId: input.payment.cashSessionId ?? null, staffId: actor.staffId, createdAt: new Date() });
      paid += input.payment.amountCents;
    }
    // (Han, 3 Dec 2026: unpaid orders don't leave) Paid in full, on terms, or released by a Manager with a reason
    const unpaid = await unpaidBlock(tx, { ...o, paidCents: paid }, 'handover');
    if (unpaid) fail(unpaid);
    const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id));
    const moves: Parameters<typeof applyMovement>[2] = [];
    for (const l of lines) {
      if (l.stockItemId) for (const u of l.lots ?? []) moves.push({ stockItemId: l.stockItemId, locationId: o.locationId, lotId: u.lotId, deltas: { committed: -u.quantity } });
      await tx.update(orderLines).set({ fulfilled: l.fulfilled + (l.stockItemId ? l.committed : l.quantity - l.fulfilled), committed: 0 }).where(eq(orderLines.id, l.id));
    }
    if (moves.length) await applyMovement(tx, { organisationId: o.organisationId, reason: 'fulfilled', staffId: actor.staffId, refType: 'order', refId: o.number }, moves);
    const status = paid >= o.totalCents ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
    await tx.update(orders).set({ fulfilmentStatus: 'fulfilled', paidCents: paid, paymentStatus: status, status: 'completed', completedAt: new Date() }).where(eq(orders.id, o.id));
    if (o.paymentMethod === 'terms' && o.companyId) {
      const { invoiceOrder } = await import('./fulfilment');
      await invoiceOrder(tx, o, actor.staffId, []);
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'order.handover', actorStaffId: actor.staffId, locationId: o.locationId, entityType: 'order', entityId: o.id, after: { paid } });
  }, actor.organisationId);
}

// ---- Special orders ----

/** Turns a back-ordered line into a special order: the units go on a draft purchase order for the preferred supplier. */
export async function markSpecialOrder(actor: Actor, orderLineId: number) {
  requirePermission(actor, 'po.draft');
  return withOrg(async (tx) => {
    const [l] = await tx.select().from(orderLines).where(eq(orderLines.id, orderLineId)).for('update');
    if (!l || !l.stockItemId || l.backordered <= 0) return fail('Only a back-ordered stock line can be a special order.');
    if (l.special) fail('This line is already a special order.');
    const [o] = await tx.select().from(orders).where(eq(orders.id, l.orderId));
    const [si] = await tx.select({ s: supplierItems, sup: suppliers }).from(supplierItems).innerJoin(suppliers, eq(suppliers.id, supplierItems.supplierId))
      .where(eq(supplierItems.stockItemId, l.stockItemId)).orderBy(sql`${supplierItems.preferred} desc`, asc(supplierItems.id)).limit(1);
    // Say where to set it up (QA loop 2026-12-03, L1 O-33)
    if (!si) fail('No supplier is set up for this item. In Purchasing, open Suppliers, choose the supplier and add the item under “What we buy from them”, then try again.');
    let [po] = await tx.select().from(purchaseOrders).where(and(eq(purchaseOrders.supplierId, si.sup.id), eq(purchaseOrders.destinationId, o.locationId), eq(purchaseOrders.status, 'draft'))).orderBy(asc(purchaseOrders.id)).limit(1);
    if (!po) {
      const { number } = await allocate(tx, actor.organisationId, 'purchase_order');
      const [{ id: poId }] = await tx.insert(purchaseOrders).values({ organisationId: actor.organisationId, number, supplierId: si.sup.id, destinationId: o.locationId, currency: si.s.currency ?? si.sup.defaultCurrency, termsDays: si.sup.termsDays, note: `Special orders`, createdBy: actor.staffId }).$returningId();
      [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    }
    const qty = Math.max(l.backordered, si.s.minOrder);
    const [pl] = await tx.insert(poLines).values({ organisationId: actor.organisationId, poId: po.id, stockItemId: l.stockItemId, quantity: qty, unitCost: si.s.lastCost ?? 0 }).$returningId();
    await tx.update(purchaseOrders).set({ goodsTotal: sql`${purchaseOrders.goodsTotal} + ${qty * (si.s.lastCost ?? 0)}` }).where(eq(purchaseOrders.id, po.id));
    await tx.update(orderLines).set({ special: true, poLineId: pl.id }).where(eq(orderLines.id, l.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'order.special', actorStaffId: actor.staffId, entityType: 'order', entityId: o.id, after: { line: l.id, po: po.number, quantity: qty } });
    return po;
  }, actor.organisationId);
}
