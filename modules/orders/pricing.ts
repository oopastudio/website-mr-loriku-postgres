// What a buyer pays, and what the storefront shows about stock (spec section 5 "Prices" and 6 "Ordering").
// Price order: the school's storefront price → the company's price list (the highest quantity break the
// line reaches) → the retail price. Stock shows as a badge, never a number.

import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { locations, settings } from '@/modules/platform/schema';
import { priceListItems, schoolItems } from '@/modules/portal/schema';
import { settingNumber } from '@/modules/purchasing/service';

export type Buyer = { accountType: 'guest' | 'individual' | 'business' | 'reseller' | 'school'; companyId: number | null; priceListId: number | null; schoolId: number | null };
export const GUEST: Buyer = { accountType: 'guest', companyId: null, priceListId: null, schoolId: null };

export type PricedLine = {
  variantId: number; productId: number; categoryId: number | null; title: string; sku: string | null; quantity: number;
  stockItemId: number | null; tracked: boolean; avgCostCents: number;
  listPriceCents: number; unitPriceCents: number; priceSource: 'retail' | 'price_list' | 'school';
  nameMaxChars: number | null; service: string | null;
};

const retailCents = (v: { priceCents: number | null; price: string }) => v.priceCents ?? Math.round(Number(v.price) * 100);

export async function priceLines(tx: Tx, buyer: Buyer, lines: { variantId: number; quantity: number }[]): Promise<PricedLine[]> {
  const ids = [...new Set(lines.map((l) => l.variantId))];
  if (!ids.length) return [];
  const rows = await tx.select({ v: variants, p: { id: products.id, title: products.title, categoryId: products.categoryId, status: products.status }, si: { id: stockItems.id, tracked: stockItems.tracked, avg: stockItems.avgCostCents } })
    .from(variants).innerJoin(products, eq(products.id, variants.productId)).leftJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(inArray(variants.id, ids));
  const byId = new Map(rows.map((r) => [r.v.id, r]));
  const school = buyer.schoolId ? await tx.select().from(schoolItems).where(and(eq(schoolItems.companyId, buyer.schoolId), inArray(schoolItems.variantId, ids), eq(schoolItems.active, true))) : [];
  const breaks = buyer.priceListId ? await tx.select().from(priceListItems).where(and(eq(priceListItems.priceListId, buyer.priceListId), inArray(priceListItems.variantId, ids))).orderBy(desc(priceListItems.minQty)) : [];
  return lines.map((l) => {
    const r = byId.get(l.variantId);
    if (!r || r.p.status !== 'active' || !r.v.available) throw new PricingError(`One of the items is no longer sold${r ? `: ${r.p.title}` : ''}.`);
    const list = retailCents(r.v);
    const s = school.find((x) => x.variantId === l.variantId);
    const b = breaks.find((x) => x.variantId === l.variantId && l.quantity >= x.minQty);
    const [unit, source]: [number, PricedLine['priceSource']] = s ? [s.priceCents, 'school'] : b ? [b.priceCents, 'price_list'] : [list, 'retail'];
    if (source === 'retail' && unit <= 0) throw new PricingError(`${r.p.title} has no price yet. Ask us for a quote instead.`);
    return {
      variantId: r.v.id, productId: r.p.id, categoryId: r.p.categoryId, title: r.v.title && r.v.title !== 'Default Title' ? `${r.p.title} – ${r.v.title}` : r.p.title, sku: r.v.sku, quantity: l.quantity,
      stockItemId: r.si?.id ?? null, tracked: r.si?.tracked ?? false, avgCostCents: r.si?.avg ?? 0,
      listPriceCents: list, unitPriceCents: unit, priceSource: source, nameMaxChars: s?.nameMaxChars ?? null, service: s?.service ?? null,
    };
  });
}

export class PricingError extends Error {
  readonly status = 400;
}

/** The location that packs website orders: the setting, or the first active shop. */
export async function portalLocationId(tx: Tx): Promise<number> {
  const [s] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'portal_location_code'));
  const code = typeof s?.value === 'string' ? s.value.trim() : '';
  const [loc] = code
    ? await tx.select({ id: locations.id }).from(locations).where(eq(locations.code, code))
    : await tx.select({ id: locations.id }).from(locations).where(and(eq(locations.active, true), eq(locations.type, 'shop'))).orderBy(asc(locations.id)).limit(1);
  if (!loc) throw new PricingError('No shop is set up to pack website orders.');
  return loc.id;
}

export type StockBadge = 'in_stock' | 'low' | 'back_order';

/** Badges for the storefront: available at the packing location, against the low-stock setting. */
export async function stockBadges(tx: Tx, variantIds: number[]): Promise<Map<number, StockBadge>> {
  const out = new Map<number, StockBadge>();
  if (!variantIds.length) return out;
  const loc = await portalLocationId(tx);
  const low = await settingNumber(tx, 'low_stock_threshold', 3);
  const rows = await tx.select({ variantId: stockItems.variantId, tracked: stockItems.tracked, available: sql<number>`coalesce(${stockLevels.available}, 0)::int` })
    .from(stockItems).leftJoin(stockLevels, and(eq(stockLevels.stockItemId, stockItems.id), eq(stockLevels.locationId, loc)))
    .where(inArray(stockItems.variantId, variantIds));
  for (const id of variantIds) out.set(id, 'back_order');
  for (const r of rows) out.set(r.variantId, !r.tracked ? 'in_stock' : r.available <= 0 ? 'back_order' : r.available <= low ? 'low' : 'in_stock');
  return out;
}

/** The quantity breaks a reseller sees on a product page. */
export async function quantityBreaks(tx: Tx, priceListId: number, variantId: number) {
  return tx.select({ minQty: priceListItems.minQty, priceCents: priceListItems.priceCents }).from(priceListItems)
    .where(and(eq(priceListItems.priceListId, priceListId), eq(priceListItems.variantId, variantId), lte(priceListItems.minQty, 100000))).orderBy(asc(priceListItems.minQty));
}
