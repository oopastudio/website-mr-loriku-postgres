// Promotions (spec section 12): percentage or fixed amount off, buy X get Y, and bundles; by code or
// automatic; scoped to categories, collections, variants or account types; with dates, a minimum spend,
// usage limits in total and per customer, and a stacking rule. Without stacking the best single
// promotion wins; stackable ones add to it. The discount never exceeds the order.

import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { withOrg, type Tx } from '@/lib/db/client';
import { requirePermission, type Actor } from '@/lib/permissions';
import { collectionProducts } from '@/modules/catalogue/schema';
import { promotionRedemptions, promotions, type Promotion } from './schema';

export type PromoLine = { variantId: number; productId: number; categoryId: number | null; quantity: number; unitPriceCents: number };
export type PromoContext = { lines: PromoLine[]; codes: string[]; accountType: string; accountId?: number | null; phone?: string | null; channel: 'till' | 'portal' | 'staff'; at?: Date };
export type AppliedPromotion = { promotionId: number; name: string; code: string | null; discountCents: number };

export class PromotionError extends Error {
  readonly status = 400;
}

const normCode = (c: string) => c.trim().toUpperCase();

/** The discount one promotion gives on the lines it covers (pure; exported for tests). */
export function discountFor(p: Pick<Promotion, 'kind' | 'value' | 'buyQty' | 'getQty'>, lines: { quantity: number; unitPriceCents: number }[]): number {
  const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
  if (!subtotal) return 0;
  const units = lines.flatMap((l) => Array.from({ length: l.quantity }, () => l.unitPriceCents)).sort((a, b) => b - a);
  switch (p.kind) {
    case 'percent':
      return Math.floor((subtotal * Math.min(100, Math.max(0, p.value))) / 100);
    case 'fixed':
      return Math.min(subtotal, Math.max(0, p.value));
    case 'buy_x_get_y': {
      const buy = p.buyQty ?? 0, get = p.getQty ?? 0;
      if (buy < 1 || get < 1) return 0;
      // Every group of buy + get units (most expensive first): the cheapest `get` in the group are free
      let off = 0;
      for (let i = 0; i + buy + get <= units.length; i += buy + get) off += units.slice(i + buy, i + buy + get).reduce((n, u) => n + u, 0);
      return Math.min(subtotal, off); // (QA loop 2026-12-03, B4-1)
    }
    case 'bundle': {
      const size = p.buyQty ?? 0;
      if (size < 2) return 0;
      let off = 0;
      // A bundle price below 0 can't take off more than the items cost (QA loop 2026-12-03, B4-1)
      for (let i = 0; i + size <= units.length; i += size) { const sum = units.slice(i, i + size).reduce((n, u) => n + u, 0); off += Math.min(sum, Math.max(0, sum - p.value)); }
      // Never more than the lines it applies to, whatever was saved (B4-1)
      return Math.min(subtotal, off);
    }
    default:
      return 0;
  }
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
    eligible.push({ promotionId: p.id, name: p.name, code: p.code, discountCents: off });
    if (p.stackable) stackable.add(p.id);
  }
  const single = eligible.filter((e) => !stackable.has(e.promotionId)).sort((a, b) => b.discountCents - a.discountCents)[0];
  const applied = [...(single ? [single] : []), ...eligible.filter((e) => stackable.has(e.promotionId))];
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
  if (input.kind === 'buy_x_get_y' && (!input.buyQty || !input.getQty)) throw new PromotionError('Say how many to buy and how many are free.');
  if (input.kind === 'bundle' && (!input.buyQty || input.buyQty < 2)) throw new PromotionError('A bundle has at least 2 items.');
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
