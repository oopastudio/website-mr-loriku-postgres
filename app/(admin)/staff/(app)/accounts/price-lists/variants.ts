import 'server-only';
import { and, asc, eq, inArray, ilike as likeOp, ne, or } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { products, variants } from '@/modules/catalogue/schema';

export type VariantName = { id: number; product: string; variant: string; sku: string | null; priceCents: number | null; price: string };

const cols = { id: variants.id, product: products.title, variant: variants.title, sku: variants.sku, priceCents: variants.priceCents, price: variants.price };

/** Variants matching a barcode, SKU or title, for the "add an item" finder on price list pages. */
export function findVariants(orgId: number, q: string | undefined) {
  if (!q?.trim()) return Promise.resolve([] as VariantName[]);
  const t = q.trim();
  const like = `%${t.replace(/[%_]/g, '')}%`;
  return withOrg((tx) => tx.select(cols).from(variants).innerJoin(products, eq(products.id, variants.productId))
    .where(and(ne(products.status, 'archived'), or(eq(variants.barcode, t), likeOp(variants.sku, like), likeOp(products.title, like), likeOp(variants.title, like))))
    .orderBy(asc(products.title), asc(variants.position)).limit(20), orgId);
}

/** Names for variants, keyed by id. */
export async function variantNames(tx: Tx, ids: number[]) {
  if (!ids.length) return new Map<number, VariantName>();
  const rows = await tx.select(cols).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

/** The variant's normal shop price in cents. */
export const shopPrice = (v: Pick<VariantName, 'priceCents' | 'price'>) => v.priceCents ?? Math.round(Number(v.price) * 100);
