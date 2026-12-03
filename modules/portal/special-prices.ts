// Special prices (Han, 30 Nov): a price for one product, every size and colour, for one company or a whole group
// of accounts (all business accounts, all resellers).
//
//   Sales Staff propose → a Manager or Owner approves or rejects (price.special.propose has effect 'approval').
//   A Manager's or Owner's own price applies straight away (effect 'allow'); the screen asks them to confirm.
//
// Every proposal stays as a row in special_prices, so the table is the history: who proposed, who decided, when,
// the price before and after, the reason and the note. Each step is also in the audit log.
//
// What a business customer pays for a product: their company's special price, else their group's, else their
// price list, else the shop price. A special price never charges more than the shop price of a size.

import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { money } from '@/lib/format';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { productImages, products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { staff } from '@/modules/identity/schema';
import { priceListItems, specialPrices } from './schema';

export type GroupType = 'business' | 'reseller';
export const GROUPS: GroupType[] = ['business', 'reseller'];
export const GROUP_LABEL: Record<GroupType, string> = { business: 'All business accounts', reseller: 'All resellers' };
export type Target = { companyId: number; groupType?: undefined } | { groupType: GroupType; companyId?: undefined };
export type SpecialPrice = typeof specialPrices.$inferSelect;

export class SpecialPriceError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => {
  throw new SpecialPriceError(m);
};

const retail = (v: { priceCents: number | null; price: string }) => v.priceCents ?? Math.round(Number(v.price) * 100);

const targetWhere = (t: Target) =>
  t.companyId != null ? eq(specialPrices.companyId, t.companyId) : and(isNull(specialPrices.companyId), eq(specialPrices.groupType, t.groupType!));

export function parseTarget(raw: string): Target | null {
  const [kind, v] = raw.split(':');
  if (kind === 'company' && Number.isSafeInteger(Number(v)) && Number(v) > 0) return { companyId: Number(v) };
  if (kind === 'group' && (GROUPS as string[]).includes(v)) return { groupType: v as GroupType };
  return null;
}
export const targetKey = (t: { companyId: number | null; groupType: string | null }) => (t.companyId != null ? `company:${t.companyId}` : `group:${t.groupType}`);

async function targetName(tx: Tx, t: Target) {
  if (t.groupType) return GROUP_LABEL[t.groupType];
  const [c] = await tx.select({ name: companies.name, type: companies.type, status: companies.status }).from(companies).where(eq(companies.id, t.companyId!));
  if (!c) return fail('That account doesn’t exist.');
  if (c.type !== 'business' && c.type !== 'reseller') fail('Special prices are for business and reseller accounts.');
  return c.name;
}

async function productFor(tx: Tx, productId: number) {
  const [p] = await tx.select({ id: products.id, title: products.title, status: products.status }).from(products).where(eq(products.id, productId));
  if (!p || p.status === 'archived') return fail('That product isn’t sold any more.');
  const vs = await tx.select({ priceCents: variants.priceCents, price: variants.price }).from(variants).where(eq(variants.productId, productId));
  const prices = vs.map(retail).filter((c) => c > 0);
  return { ...p, minRetail: prices.length ? Math.min(...prices) : 0, maxRetail: prices.length ? Math.max(...prices) : 0 };
}

const activeFor = (tx: Tx, t: Target, productId: number) =>
  tx.select().from(specialPrices).where(and(targetWhere(t), eq(specialPrices.productId, productId), eq(specialPrices.status, 'active'))).for('update').then((r) => r[0] ?? null);

/**
 * Proposes a special price (priceCents) or its removal (priceCents null). For a Manager or Owner it applies
 * at once; for Sales Staff it waits for a Manager or Owner. A newer proposal for the same account and product
 * replaces one still waiting.
 */
export async function proposeSpecialPrice(actor: Actor, input: { target: Target; productId: number; priceCents: number | null; reason?: string }, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'price.special.propose');
  const direct = d.outcome !== 'approval';
  const reason = input.reason?.trim().slice(0, 500) || null;
  if (!direct && !reason) fail('Add a reason, so the Manager knows why.');
  if (input.priceCents != null && (!Number.isSafeInteger(input.priceCents) || input.priceCents <= 0)) fail('Enter a price above $0.');
  return withOrg(async (tx) => {
    const who = await targetName(tx, input.target);
    const p = await productFor(tx, input.productId);
    if (input.priceCents != null && p.maxRetail > 0 && input.priceCents >= p.maxRetail) fail(`The special price must be below the shop price (${money(p.maxRetail / 100)}).`);
    const current = await activeFor(tx, input.target, p.id);
    if (input.priceCents == null && !current) fail('There’s no special price to remove.');
    if (current && input.priceCents === current.priceCents) fail('That’s already the special price.');
    const now = new Date();
    await tx.update(specialPrices).set({ status: 'replaced' }).where(and(targetWhere(input.target), eq(specialPrices.productId, p.id), eq(specialPrices.status, 'pending')));
    const base = { organisationId: actor.organisationId, companyId: input.target.companyId ?? null, groupType: input.target.groupType ?? null, productId: p.id, priceCents: input.priceCents, previousCents: current?.priceCents ?? null, reason, proposedBy: actor.staffId };
    let id: number;
    if (direct) {
      if (current) await tx.update(specialPrices).set({ status: 'replaced' }).where(eq(specialPrices.id, current.id));
      [{ id }] = await tx.insert(specialPrices).values({ ...base, status: input.priceCents == null ? 'removed' : 'active', decidedBy: actor.staffId, decidedAt: now }).$returningId();
    } else {
      [{ id }] = await tx.insert(specialPrices).values({ ...base, status: 'pending' }).$returningId();
      const what = input.priceCents == null ? 'remove the special price' : `${money(input.priceCents / 100)}`;
      await notify(tx, actor.organisationId, (await staffWithRoles(tx, ['owner', 'manager'])).filter((s) => s !== actor.staffId), {
        type: 'price.special.pending', title: `Special price to approve: ${p.title}`, body: `${actor.name} proposed ${what} for ${who}`, href: '/admin/special-prices', refType: 'special_price', refId: id,
      });
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: direct ? 'price.special.set' : 'price.special.propose', actorStaffId: actor.staffId, entityType: 'special_price', entityId: id, before: current ? { priceCents: current.priceCents } : undefined, after: { target: targetKey(base), productId: p.id, priceCents: input.priceCents, reason }, ip: ctx.ip });
    const [row] = await tx.select().from(specialPrices).where(eq(specialPrices.id, id));
    return { row, applied: direct };
  }, actor.organisationId);
}

/** A Manager or Owner approves or rejects a waiting proposal. Nobody decides their own. */
export async function decideSpecialPrice(actor: Actor, id: number, decision: 'approve' | 'reject', note?: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'price.special.approve');
  return withOrg(async (tx) => {
    const [row] = await tx.select().from(specialPrices).where(eq(specialPrices.id, id)).for('update');
    if (!row) return fail('That proposal doesn’t exist.');
    if (row.status !== 'pending') fail('This proposal has already been decided.');
    if (row.proposedBy === actor.staffId) fail('Someone else has to decide your own proposal.');
    const target: Target = row.companyId != null ? { companyId: row.companyId } : { groupType: row.groupType as GroupType };
    const now = new Date();
    const clean = note?.trim().slice(0, 500) || null;
    if (decision === 'approve') {
      const current = await activeFor(tx, target, row.productId);
      if (current) await tx.update(specialPrices).set({ status: 'replaced' }).where(eq(specialPrices.id, current.id));
      if (row.priceCents == null && !current) fail('There’s no special price to remove any more.');
      if (row.priceCents != null) {
        const p = await productFor(tx, row.productId);
        if (p.maxRetail > 0 && row.priceCents >= p.maxRetail) fail('The shop price has changed and is now at or below this special price. Reject it and propose a new one.');
      }
      await tx.update(specialPrices).set({ status: row.priceCents == null ? 'removed' : 'active', previousCents: current?.priceCents ?? null, decidedBy: actor.staffId, decidedAt: now, note: clean }).where(eq(specialPrices.id, id));
    } else {
      await tx.update(specialPrices).set({ status: 'rejected', decidedBy: actor.staffId, decidedAt: now, note: clean }).where(eq(specialPrices.id, id));
    }
    const [p] = await tx.select({ title: products.title }).from(products).where(eq(products.id, row.productId));
    await notify(tx, row.organisationId, [row.proposedBy], {
      type: `price.special.${decision === 'approve' ? 'approved' : 'rejected'}`, title: `Special price ${decision === 'approve' ? 'approved' : 'rejected'}: ${p?.title ?? 'product'}`, body: clean ? `${actor.name}: ${clean}` : `By ${actor.name}`, href: '/admin/special-prices', refType: 'special_price', refId: id,
    });
    await writeAudit(tx, { organisationId: row.organisationId, action: `price.special.${decision}`, actorStaffId: actor.staffId, entityType: 'special_price', entityId: id, after: { target: targetKey(row), productId: row.productId, priceCents: row.priceCents, note: clean }, ip: ctx.ip });
    return decision;
  }, actor.organisationId);
}

// ---- Reading ----

export type SpecialRow = SpecialPrice & { product: string; target: string; proposedByName: string | null; decidedByName: string | null; minRetail: number; maxRetail: number };

/** Special prices for the back office: by status, optionally for one account or group, newest first. */
export async function specialPriceRows(organisationId: number, opts: { status?: string[]; target?: Target | null; productId?: number; limit?: number } = {}): Promise<SpecialRow[]> {
  return withOrg(async (tx) => {
    const proposer = sql<string | null>`(select name from ${staff} where ${staff.id} = ${specialPrices.proposedBy})`;
    const decider = sql<string | null>`(select name from ${staff} where ${staff.id} = ${specialPrices.decidedBy})`;
    const company = sql<string | null>`(select name from ${companies} where ${companies.id} = ${specialPrices.companyId})`;
    const conds = [
      opts.status?.length ? inArray(specialPrices.status, opts.status) : undefined,
      opts.target ? targetWhere(opts.target) : undefined,
      opts.productId ? eq(specialPrices.productId, opts.productId) : undefined,
    ].filter(Boolean);
    const rows = await tx.select({ s: specialPrices, product: products.title, proposedByName: proposer, decidedByName: decider, company })
      .from(specialPrices).innerJoin(products, eq(products.id, specialPrices.productId))
      .where(conds.length ? and(...conds) : undefined).orderBy(desc(specialPrices.id)).limit(opts.limit ?? 500);
    const ids = [...new Set(rows.map((r) => r.s.productId))];
    const vs = ids.length ? await tx.select({ productId: variants.productId, priceCents: variants.priceCents, price: variants.price }).from(variants).where(inArray(variants.productId, ids)) : [];
    const range = new Map<number, number[]>();
    for (const v of vs) {
      const c = retail(v);
      if (c > 0) range.set(v.productId, [...(range.get(v.productId) ?? []), c]);
    }
    return rows.map((r) => {
      const pr = range.get(r.s.productId) ?? [0];
      return { ...r.s, product: r.product, target: r.s.companyId != null ? r.company ?? `Account ${r.s.companyId}` : GROUP_LABEL[r.s.groupType as GroupType] ?? r.s.groupType ?? '', proposedByName: r.proposedByName, decidedByName: r.decidedByName, minRetail: Math.min(...pr), maxRetail: Math.max(...pr) };
    });
  }, organisationId);
}

/** Active special prices for a buyer, by product: their company's, else their group's. */
export async function specialsForBuyer(tx: Tx, buyer: { accountType: string; companyId: number | null }, productIds: number[]) {
  const out = new Map<number, number>();
  if (!productIds.length || (buyer.accountType !== 'business' && buyer.accountType !== 'reseller')) return out;
  const rows = await tx.select({ productId: specialPrices.productId, priceCents: specialPrices.priceCents, companyId: specialPrices.companyId }).from(specialPrices)
    .where(and(eq(specialPrices.status, 'active'), inArray(specialPrices.productId, [...new Set(productIds)]),
      buyer.companyId != null ? sql`(${specialPrices.companyId} = ${buyer.companyId} or (${specialPrices.companyId} is null and ${specialPrices.groupType} = ${buyer.accountType}))` : and(isNull(specialPrices.companyId), eq(specialPrices.groupType, buyer.accountType))));
  for (const r of rows.filter((x) => x.companyId == null)) if (r.priceCents != null) out.set(r.productId, r.priceCents);
  for (const r of rows.filter((x) => x.companyId != null)) if (r.priceCents != null) out.set(r.productId, r.priceCents); // the company's own price wins
  return out;
}

/**
 * "Your price" on the shop for a business or reseller: per product, the lowest price they pay for one item
 * (special price or price list), with `from` when sizes differ; null when they pay the shop price (shown as N/A).
 * Per variant too, for the checkout lines.
 */
export async function yourPrices(buyer: { accountType: string; companyId: number | null; priceListId: number | null }, productIds: number[], variantIds: number[] = []) {
  return withOrg(async (tx) => {
    const vs = productIds.length || variantIds.length
      ? await tx.select({ id: variants.id, productId: variants.productId, priceCents: variants.priceCents, price: variants.price, available: variants.available }).from(variants)
        .where(sql`${productIds.length ? inArray(variants.productId, productIds) : sql`false`} or ${variantIds.length ? inArray(variants.id, variantIds) : sql`false`}`)
      : [];
    const specials = await specialsForBuyer(tx, buyer, vs.map((v) => v.productId));
    const list = buyer.priceListId && vs.length
      ? await tx.select({ variantId: priceListItems.variantId, priceCents: priceListItems.priceCents }).from(priceListItems).where(and(eq(priceListItems.priceListId, buyer.priceListId), eq(priceListItems.minQty, 1), inArray(priceListItems.variantId, vs.map((v) => v.id))))
      : [];
    const listBy = new Map(list.map((l) => [l.variantId, l.priceCents]));
    const variantPrice = new Map<number, number | null>();
    for (const v of vs) {
      const shop = retail(v);
      const sp = specials.get(v.productId);
      const pl = listBy.get(v.id);
      const own = sp != null ? Math.min(sp, shop) : pl != null && pl < shop ? pl : null;
      variantPrice.set(v.id, own != null && own < shop ? own : null);
    }
    const products: Record<number, { cents: number; from: boolean } | null> = {};
    for (const id of productIds) {
      const own = vs.filter((v) => v.productId === id && v.available).map((v) => variantPrice.get(v.id)).filter((c): c is number => c != null);
      products[id] = own.length ? { cents: Math.min(...own), from: new Set(own).size > 1 } : null;
    }
    const byVariant: Record<number, number | null> = {};
    for (const id of variantIds) byVariant[id] = variantPrice.get(id) ?? null;
    return { products, variants: byVariant };
  });
}

/** Companies that can have special prices, for the account picker. */
export async function specialPriceAccounts(organisationId: number) {
  return withOrg((tx) => tx.select({ id: companies.id, name: companies.name, type: companies.type }).from(companies)
    .where(and(inArray(companies.type, ['business', 'reseller']), ne(companies.status, 'declined'))).orderBy(companies.name), organisationId);
}

export type MySpecialPrice = { productId: number; handle: string; product: string; image: string | null; variantId: number | null; variant: string | null; cents: number; shopCents: number; from: boolean; shopFrom: boolean };

/**
 * "My special prices" (Han, 3 Dec 2026): every product a business or reseller account pays less for. A special
 * price covers the whole product (one row; `from` when sizes cost different amounts in the shop); a price-list
 * price is per size or colour (one row each), and only where the special price doesn't already apply. `from`:
 * their price differs by size; `shopFrom`: the shop price does. The same
 * rules as yourPrices: only prices under the shop price, for one item, on products still sold.
 */
export async function mySpecialPrices(buyer: { accountType: string; companyId: number | null; priceListId: number | null }): Promise<MySpecialPrice[]> {
  if (buyer.accountType !== 'business' && buyer.accountType !== 'reseller') return [];
  return withOrg(async (tx) => {
    const sp = await tx.select({ productId: specialPrices.productId }).from(specialPrices)
      .where(and(eq(specialPrices.status, 'active'), buyer.companyId != null
        ? sql`(${specialPrices.companyId} = ${buyer.companyId} or (${specialPrices.companyId} is null and ${specialPrices.groupType} = ${buyer.accountType}))`
        : and(isNull(specialPrices.companyId), eq(specialPrices.groupType, buyer.accountType))));
    const specials = await specialsForBuyer(tx, buyer, sp.map((r) => r.productId));
    const list = buyer.priceListId
      ? await tx.select({ variantId: priceListItems.variantId, priceCents: priceListItems.priceCents }).from(priceListItems).where(and(eq(priceListItems.priceListId, buyer.priceListId), eq(priceListItems.minQty, 1)))
      : [];
    const variantIds = list.map((l) => l.variantId);
    const productIds = [...specials.keys()];
    if (!productIds.length && !variantIds.length) return [];
    const vs = await tx.select({ id: variants.id, productId: variants.productId, title: variants.title, priceCents: variants.priceCents, price: variants.price, handle: products.handle, product: products.title, status: products.status })
      .from(variants).innerJoin(products, eq(products.id, variants.productId))
      .where(sql`${productIds.length ? inArray(variants.productId, productIds) : sql`false`} or ${variantIds.length ? inArray(variants.id, variantIds) : sql`false`}`);
    const live = vs.filter((v) => v.status === 'active');
    const ids = [...new Set(live.map((v) => v.productId))];
    const imgs = ids.length ? await tx.select({ productId: productImages.productId, src: productImages.src, position: productImages.position }).from(productImages).where(inArray(productImages.productId, ids)) : [];
    const image = new Map<number, string>();
    for (const i of imgs.sort((a, b) => a.position - b.position)) if (!image.has(i.productId)) image.set(i.productId, i.src);
    const out: MySpecialPrice[] = [];
    for (const productId of ids) {
      const own = live.filter((v) => v.productId === productId);
      const first = own[0];
      const sc = specials.get(productId);
      if (sc != null) {
        const shops = own.map(retail).filter((c) => c > 0);
        if (!shops.length) continue;
        const shop = Math.min(...shops);
        const cents = Math.min(sc, shop);
        if (cents >= Math.max(...shops)) continue; // no size is cheaper than the shop
        out.push({ productId, handle: first.handle, product: first.product, image: image.get(productId) ?? null, variantId: null, variant: null, cents, shopCents: shop, from: shops.some((c) => Math.min(sc, c) !== cents), shopFrom: new Set(shops).size > 1 });
        continue;
      }
      for (const v of own) {
        const pl = list.find((l) => l.variantId === v.id)?.priceCents;
        const shop = retail(v);
        if (pl == null || pl >= shop) continue;
        out.push({ productId, handle: v.handle, product: v.product, image: image.get(productId) ?? null, variantId: v.id, variant: v.title && v.title !== 'Default Title' ? v.title : null, cents: pl, shopCents: shop, from: false, shopFrom: false });
      }
    }
    return out.sort((a, b) => a.product.localeCompare(b.product) || (a.variant ?? '').localeCompare(b.variant ?? ''));
  });
}
