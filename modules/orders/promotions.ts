// Promotions (spec section 12): percentage or fixed amount off, buy X get Y, and bundles; by code or
// automatic; scoped to categories, collections, variants or account types; with dates, a minimum spend,
// usage limits in total and per customer, and a stacking rule. Without stacking the best single
// promotion wins; stackable ones add to it. The discount never exceeds the order.

import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { withOrg, type Tx } from '@/lib/db/client';
import { requirePermission, type Actor } from '@/lib/permissions';
import { collectionProducts } from '@/modules/catalogue/schema';
import { QUANTITY_MAX } from '@/lib/money-input';
import { promotionRedemptions, promotions, type Promotion } from './schema';

export type PromoLine = { variantId: number; productId: number; categoryId: number | null; quantity: number; unitPriceCents: number };
export type PromoContext = { lines: PromoLine[]; codes: string[]; accountType: string; accountId?: number | null; phone?: string | null; channel: 'till' | 'portal' | 'staff'; at?: Date };
// variantIds: the lines the promotion covers, so the order spreads its discount over those lines only and a
// return refunds each line's own net price (QA loop 2026-12-03, W5-1)
export type AppliedPromotion = { promotionId: number; name: string; code: string | null; discountCents: number; variantIds: number[] };

export class PromotionError extends Error {
  readonly status = 400;
}

const normCode = (c: string) => c.trim().toUpperCase();

/** What one promotion takes off each unit it covers (pure). `units` are the units' prices still to pay, in any
 *  order; the result is in the same order. Stacked promotions call this on what the earlier ones left, so a unit
 *  is never discounted below 0 and a free unit isn't put into a bundle as well (QA loop 2026-12-03, B5-1). */
export function unitDiscounts(p: Pick<Promotion, 'kind' | 'value' | 'buyQty' | 'getQty'>, units: number[]): number[] {
  const off = units.map(() => 0);
  const subtotal = units.reduce((n, u) => n + u, 0);
  if (!subtotal) return off;
  // Most expensive first, as the groups below are made
  const order = units.map((_, i) => i).sort((a, b) => units[b] - units[a] || a - b);
  /** Spreads `total` over the units at `idx` in proportion to their price; the rounding goes on the first with room. */
  const spread = (idx: number[], total: number) => {
    const base = idx.reduce((n, i) => n + units[i], 0);
    let left = Math.min(total, base);
    for (const i of idx) { const share = Math.min(units[i] - off[i], left, Math.floor((total * units[i]) / Math.max(1, base))); off[i] += share; left -= share; }
    for (const i of idx) { if (left <= 0) break; const share = Math.min(units[i] - off[i], left); off[i] += share; left -= share; }
  };
  switch (p.kind) {
    case 'percent':
      spread(order, Math.floor((subtotal * Math.min(100, Math.max(0, p.value))) / 100));
      break;
    case 'fixed':
      spread(order, Math.min(subtotal, Math.max(0, p.value)));
      break;
    case 'buy_x_get_y': {
      const buy = p.buyQty ?? 0, get = p.getQty ?? 0;
      if (buy < 1 || get < 1) break;
      // Every group of buy + get units (most expensive first): the cheapest `get` in the group are free
      for (let i = 0; i + buy + get <= order.length; i += buy + get) for (const j of order.slice(i + buy, i + buy + get)) off[j] = units[j];
      break;
    }
    case 'bundle': {
      const size = p.buyQty ?? 0;
      if (size < 2) break;
      // A bundle price below 0 can't take off more than the items cost (QA loop 2026-12-03, B4-1)
      for (let i = 0; i + size <= order.length; i += size) { const g = order.slice(i, i + size); const sum = g.reduce((n, j) => n + units[j], 0); spread(g, Math.max(0, sum - p.value)); }
      break;
    }
  }
  return off;
}

/** The discount one promotion gives on the lines it covers (pure; exported for tests). Never more than the
 *  lines it applies to, whatever was saved (B4-1). */
export function discountFor(p: Pick<Promotion, 'kind' | 'value' | 'buyQty' | 'getQty'>, lines: { quantity: number; unitPriceCents: number }[]): number {
  return unitDiscounts(p, lines.flatMap((l) => Array.from({ length: l.quantity }, () => l.unitPriceCents))).reduce((n, u) => n + u, 0);
}

/** Works out the promotions an order gets. Unknown or ineligible codes come back in `errors`. */
export async function evaluatePromotions(tx: Tx, ctx: PromoContext) {
  const at = ctx.at ?? new Date();
  const codes = [...new Set(ctx.codes.map(normCode).filter(Boolean))];
  const candidates = await tx.select().from(promotions).where(and(eq(promotions.active, true), codes.length ? or(isNull(promotions.code), inArray(sql`upper(${promotions.code})`, codes)) : isNull(promotions.code)));
  const errors: string[] = [];
  for (const c of codes) if (!candidates.some((p) => p.code && normCode(p.code) === c)) errors.push(`The code ${c} isn’t valid.`);

  const productIds = [...new Set(ctx.lines.map((l) => l.productId))];
  const memberships = productIds.length && candidates.some((p) => p.scope.collectionIds?.length)
    ? await tx.select({ productId: collectionProducts.productId, collectionId: collectionProducts.collectionId }).from(collectionProducts).where(inArray(collectionProducts.productId, productIds))
    : [];
  const subtotal = ctx.lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);

  const eligible: AppliedPromotion[] = [];
  const stackable = new Set<number>();
  const covers = new Map<number, { p: Promotion; lines: number[] }>(); // the lines each promotion covers (B5-1)
  for (const p of candidates) {
    const label = p.code ? `The code ${normCode(p.code)}` : null;
    const why = (m: string) => { if (label) errors.push(`${label} ${m}`); };
    if (!p.channels.includes(ctx.channel)) { why('can’t be used here.'); continue; }
    if ((p.startsAt && at < p.startsAt) || (p.endsAt && at > p.endsAt)) { why('isn’t running now.'); continue; }
    if (p.scope.accountTypes?.length && !p.scope.accountTypes.includes(ctx.accountType)) { why('isn’t for this kind of account.'); continue; }
    if (p.usageLimit != null && p.used >= p.usageLimit) { why('has been used up.'); continue; }
    if (subtotal < p.minSpendCents) { why(`needs a spend of at least $${(p.minSpendCents / 100).toFixed(2)}.`); continue; }
    if (p.perCustomerLimit != null && (ctx.accountId || ctx.phone)) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(promotionRedemptions)
        .where(and(eq(promotionRedemptions.promotionId, p.id), ctx.accountId ? eq(promotionRedemptions.accountId, ctx.accountId) : eq(promotionRedemptions.phone, ctx.phone!)));
      if (n >= p.perCustomerLimit) { why('has already been used the most times allowed.'); continue; }
    }
    const s = p.scope;
    const scoped = !s.categoryIds?.length && !s.collectionIds?.length && !s.variantIds?.length;
    const lines = scoped ? ctx.lines : ctx.lines.filter((l) => (s.variantIds?.includes(l.variantId)) || (l.categoryId != null && s.categoryIds?.includes(l.categoryId)) || memberships.some((m) => m.productId === l.productId && s.collectionIds?.includes(m.collectionId)));
    const off = discountFor(p, lines);
    if (off <= 0) { why('doesn’t apply to anything in the cart.'); continue; }
    eligible.push({ promotionId: p.id, name: p.name, code: p.code, discountCents: off, variantIds: [...new Set(lines.map((l) => l.variantId))] }); // (QA loop 2026-12-03, W5-1)
    covers.set(p.id, { p, lines: ctx.lines.map((l, i) => (lines.includes(l) ? i : -1)).filter((i) => i >= 0) });
    if (p.stackable) stackable.add(p.id);
  }
  const single = eligible.filter((e) => !stackable.has(e.promotionId)).sort((a, b) => b.discountCents - a.discountCents)[0];
  const applied = [...(single ? [single] : []), ...eligible.filter((e) => stackable.has(e.promotionId))];
  // Stacked promotions are worked out in turn, each on what the ones before it left to pay on each unit, so the
  // same units aren't discounted twice: 16 polos came to $0.00 with "buy 3 get 1" plus a bundle (QA loop 2026-12-03, B5-1)
  const unitsLeft = ctx.lines.map((l) => Array.from({ length: l.quantity }, () => l.unitPriceCents));
  for (const a of applied) {
    const c = covers.get(a.promotionId)!;
    const slots = c.lines.flatMap((li) => unitsLeft[li].map((_, u) => [li, u] as const));
    const off = unitDiscounts(c.p, slots.map(([li, u]) => unitsLeft[li][u]));
    slots.forEach(([li, u], k) => { unitsLeft[li][u] -= off[k]; });
    a.discountCents = off.reduce((n, o) => n + o, 0);
  }
  let left = subtotal;
  for (const a of applied) { a.discountCents = Math.min(a.discountCents, left); left -= a.discountCents; }
  const used = applied.filter((a) => a.discountCents > 0);
  for (const e of eligible) if (e.code && !used.includes(e)) errors.push(`The code ${normCode(e.code)} can’t be combined with a better offer already applied.`);
  return { applied: used, discountCents: subtotal - left, errors };
}

/** Records the redemptions with the order, re-checking total usage limits under a row lock. */
export async function redeemPromotions(tx: Tx, organisationId: number, orderId: number, applied: AppliedPromotion[], who: { accountId?: number | null; phone?: string | null }) {
  for (const a of applied) {
    const [p] = await tx.select().from(promotions).where(eq(promotions.id, a.promotionId)).for('update');
    if (p.usageLimit != null && p.used >= p.usageLimit) throw new PromotionError(`${p.name} has just been used up. Remove it and try again.`);
    await tx.update(promotions).set({ used: p.used + 1 }).where(eq(promotions.id, p.id));
    await tx.insert(promotionRedemptions).values({ organisationId, promotionId: p.id, orderId, accountId: who.accountId ?? null, phone: who.phone ?? null, discountCents: a.discountCents });
  }
}

export type PromotionInput = {
  name: string; code?: string | null; kind: 'percent' | 'fixed' | 'buy_x_get_y' | 'bundle'; value: number; buyQty?: number | null; getQty?: number | null;
  scope?: Promotion['scope']; startsAt?: Date | null; endsAt?: Date | null; minSpendCents?: number; usageLimit?: number | null; perCustomerLimit?: number | null;
  stackable?: boolean; channels?: string[]; active?: boolean;
};

/** Creates or updates a promotion (promotion.manage: Owner). */
export async function savePromotion(actor: Actor, input: PromotionInput, id?: number) {
  requirePermission(actor, 'promotion.manage');
  if (!input.name.trim()) throw new PromotionError('Name the promotion.');
  // Amounts are checked here, not only in the form: a blank or negative bundle price gave the bundle away, and
  // a percent like 12.5 was quietly rounded to 13 (QA loop 2026-12-03, B4-1, B4-9)
  if (input.kind === 'percent' && (!Number.isInteger(input.value) || input.value < 1 || input.value > 100)) throw new PromotionError('Enter the percentage as a whole number from 1 to 100, like 15.');
  if (input.kind === 'fixed' && !(Number.isSafeInteger(input.value) && input.value > 0)) throw new PromotionError('Enter the amount off, more than 0, like 5.00.');
  if (input.kind === 'bundle' && !(Number.isSafeInteger(input.value) && input.value > 0)) throw new PromotionError('Enter the bundle price, more than 0, like 30.00.');
  if (input.minSpendCents != null && !(Number.isSafeInteger(input.minSpendCents) && input.minSpendCents >= 0)) throw new PromotionError('The minimum spend can’t be negative. Leave it blank for none.');
  // Counts are whole numbers in range: −1, 0 and 2.5 were saved, and the promotion never applied or was used up
  // from the start (QA loop 2026-12-03, B5-11)
  const whole = (n: number | null | undefined, min: number) => n != null && Number.isInteger(n) && n >= min && n <= QUANTITY_MAX;
  if (input.kind === 'buy_x_get_y' && !(whole(input.buyQty, 1) && whole(input.getQty, 1))) throw new PromotionError('Enter how many to buy and how many are free as whole numbers from 1 to 100,000.');
  if (input.kind === 'bundle' && !whole(input.buyQty, 2)) throw new PromotionError('Enter the bundle size as a whole number from 2 to 100,000.');
  if (input.usageLimit != null && !whole(input.usageLimit, 1)) throw new PromotionError('Enter the uses in total as a whole number from 1 to 100,000, or leave it blank for no limit.');
  if (input.perCustomerLimit != null && !whole(input.perCustomerLimit, 1)) throw new PromotionError('Enter the uses per customer as a whole number from 1 to 100,000, or leave it blank for no limit.');
  if (input.startsAt && input.endsAt && input.endsAt < input.startsAt) throw new PromotionError('The end date is before the start date.');
  const values = {
    name: input.name.trim(), code: input.code?.trim() ? normCode(input.code) : null, kind: input.kind, value: Math.round(input.value), buyQty: input.buyQty ?? null, getQty: input.getQty ?? null,
    scope: input.scope ?? {}, startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null, minSpendCents: Math.max(0, Math.round(input.minSpendCents ?? 0)),
    usageLimit: input.usageLimit ?? null, perCustomerLimit: input.perCustomerLimit ?? null, stackable: !!input.stackable, channels: input.channels?.length ? input.channels : ['till', 'portal'], active: input.active ?? true,
  };
  return withOrg(async (tx) => {
    if (values.code) {
      const [dup] = await tx.select({ id: promotions.id }).from(promotions).where(sql`upper(${promotions.code}) = ${values.code}`);
      if (dup && dup.id !== id) throw new PromotionError(`The code ${values.code} is already used by another promotion.`);
    }
    let pid = id;
    if (pid) await tx.update(promotions).set(values).where(eq(promotions.id, pid));
    else [{ id: pid }] = await tx.insert(promotions).values({ organisationId: actor.organisationId, ...values, createdBy: actor.staffId }).$returningId();
    const [p] = await tx.select().from(promotions).where(eq(promotions.id, pid!));
    await writeAudit(tx, { organisationId: actor.organisationId, action: id ? 'promotion.update' : 'promotion.create', actorStaffId: actor.staffId, entityType: 'promotion', entityId: p.id, after: values });
    return p;
  }, actor.organisationId);
}
