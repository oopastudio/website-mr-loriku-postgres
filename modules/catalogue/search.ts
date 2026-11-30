// The item finders on back-office pages (quotes, counts, purchase orders, transfers, returns) share one way of
// matching and ordering, so the same words find the same items everywhere.
//
// Many variants share their product's SKU (the import carried Shopify's), so a SKU alone can't pick a size:
// every word must match the SKU, the product or the variant ("A49022 navy M", "swindon polo green xl").

import { and, eq, like, or, type AnyColumn } from 'drizzle-orm';
import { variantIdFromCode } from '@/lib/barcode';
import { products, variants } from './schema';

/** How many matches a finder shows; past this, add a colour or size to narrow it. */
export const FIND_LIMIT = 24;

const SIZES = ['xxs', '2xs', 'xs', 's', 'm', 'l', 'xl', 'xxl', '2xl', '3xl', 'xxxl', '4xl', '5xl', '6xl', '7xl'];
const clean = (w: string) => w.replace(/[%_\\]/g, '');

/** Every word in `q` matches the SKU, product title, variant title (or an `extra` column such as a lot code);
 *  or the whole of `q` is a barcode. A size word ("m", "xl") matches only the size at the end of the variant,
 *  so "l" doesn't also find every "Polo". */
export function itemMatch(q: string, extra: AnyColumn[] = []) {
  const t = q.trim();
  const each = t.split(/\s+/).filter(Boolean).map((raw) => {
    const w = clean(raw);
    if (SIZES.includes(w.toLowerCase())) return or(like(variants.title, `%/ ${w}`), like(variants.title, w));
    const pattern = `%${w}%`; // the default collation compares case-insensitively, as ilike did
    return or(like(variants.sku, pattern), like(products.title, pattern), like(variants.title, pattern), ...extra.map((c) => like(c, pattern)));
  });
  const labelId = variantIdFromCode(t); // a printed internal label code (29 Nov test, R2-M13)
  return or(eq(variants.barcode, t), ...(labelId ? [eq(variants.id, labelId)] : []), and(...each));
}

const sizeRank = (t: string) => {
  const last = t.split('/').pop()!.trim().toLowerCase();
  const i = SIZES.indexOf(last);
  if (i >= 0) return i;
  const n = Number.parseFloat(last); // kids' ages and numeric sizes
  return Number.isFinite(n) ? 100 + n : 1000;
};
const colour = (t: string) => t.split('/').slice(0, -1).join('/').trim();

/** Product, then colour, then size in wearing order (XS, S, M, L, XL, 2XL…), then the rest by title. */
export function bySize<T extends { product: string; variant: string | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.product.localeCompare(b.product) || colour(a.variant ?? '').localeCompare(colour(b.variant ?? '')) || sizeRank(a.variant ?? '') - sizeRank(b.variant ?? '') || (a.variant ?? '').localeCompare(b.variant ?? ''));
}
