import 'server-only';
import { and, asc, eq, gt } from 'drizzle-orm';
import { portalLocationId } from '@/modules/orders/pricing';
import type { Collection, Product, ProductImage } from '../types';
import { withOrg, type Tx } from './client';
import * as t from './schema';

// Reads the whole catalogue from the database and returns it in the shape the site uses (lib/types.ts),
// so lib/catalog.ts can serve it exactly like the old JSON export.

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : '');

/** Variants with stock on the shelf at the location that packs website orders (the same stock the checkout uses). */
async function inStockVariantIds(db: Tx): Promise<Set<number>> {
  let loc: number;
  try {
    loc = await portalLocationId(db);
  } catch {
    return new Set(); // no shop set up yet: the Shopify flag alone decides
  }
  const rows = await db.select({ id: t.stockItems.variantId }).from(t.stockItems)
    .innerJoin(t.stockLevels, and(eq(t.stockLevels.stockItemId, t.stockItems.id), eq(t.stockLevels.locationId, loc)))
    .where(and(eq(t.stockItems.tracked, true), gt(t.stockLevels.available, 0)));
  return new Set(rows.map((r) => r.id));
}

export async function loadCatalogFromDb(): Promise<{ products: Product[]; collections: Collection[] }> {
  // One transaction scoped to the site's organisation (row-level security)
  const [productRows, optionRows, imageRows, variantRows, collectionRows, linkRows, inStock] = await withOrg(async (db) => [
    await db.select().from(t.products),
    await db.select().from(t.productOptions).orderBy(asc(t.productOptions.position)),
    await db.select().from(t.productImages).orderBy(asc(t.productImages.position)),
    await db.select().from(t.variants).orderBy(asc(t.variants.position)),
    await db.select().from(t.collections),
    await db.select().from(t.collectionProducts).orderBy(asc(t.collectionProducts.position)),
    await inStockVariantIds(db),
  ] as const);

  const byProduct = <R extends { productId: number }>(rows: R[]) => {
    const m = new Map<number, R[]>();
    for (const r of rows) (m.get(r.productId) ?? m.set(r.productId, []).get(r.productId)!).push(r);
    return m;
  };
  const options = byProduct(optionRows);
  const images = byProduct(imageRows);
  const variants = byProduct(variantRows);

  const products: Product[] = productRows
    .filter((p) => p.status === 'active')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((p) => {
      const imgs: ProductImage[] = (images.get(p.id) ?? []).map((i) => ({
        id: i.id,
        src: i.src,
        width: i.width,
        height: i.height,
        position: i.position,
        variant_ids: i.variantIds,
        alt: i.alt,
      }));
      const imgById = new Map(imgs.map((i) => [i.id, i]));
      return {
        id: p.id,
        title: p.title,
        handle: p.handle,
        body_html: p.bodyHtml,
        published_at: iso(p.publishedAt),
        created_at: iso(p.createdAt),
        vendor: p.vendor,
        product_type: p.productType,
        tags: p.tags,
        options: (options.get(p.id) ?? []).map((o) => ({ name: o.name, position: o.position, values: o.values })),
        images: imgs,
        variants: (variants.get(p.id) ?? []).map((v) => ({
          id: v.id,
          title: v.title,
          option1: v.option1,
          option2: v.option2,
          option3: v.option3,
          sku: v.sku,
          // Stock on the shelf always sells; otherwise the Shopify flag (on for back-order items with no stock
          // record). Before 13 Dec 2026 only the flag counted: 35 stocked variants showed Sold out (pre-production #3).
          available: v.available || inStock.has(v.id),
          price: v.price,
          compare_at_price: v.compareAtPrice,
          position: v.position,
          featured_image: v.imageId ? imgById.get(v.imageId) ?? null : null,
        })),
      };
    });

  const handleById = new Map(productRows.map((p) => [p.id, p.handle]));
  const members = new Map<number, string[]>();
  for (const l of linkRows) {
    const h = handleById.get(l.productId);
    if (h) (members.get(l.collectionId) ?? members.set(l.collectionId, []).get(l.collectionId)!).push(h);
  }
  const collections: Collection[] = collectionRows.map((c) => ({
    id: c.id,
    title: c.title,
    handle: c.handle,
    description: c.description,
    published_at: iso(c.publishedAt),
    image: c.imageSrc ? { src: c.imageSrc, width: c.imageWidth ?? 0, height: c.imageHeight ?? 0, alt: c.imageAlt } : null,
    products_count: members.get(c.id)?.length ?? 0,
    product_handles: members.get(c.id) ?? [],
  }));

  return { products, collections };
}
