import 'server-only';
import { collectionProducts, searchProducts } from '@/lib/catalog';
import type { Product } from '@/lib/types';
import { featuredImage, isAvailable, productCompareAt, productPrice, savingPct } from './ml-home-shared';

// Product picks for the Amazon/Myer-style home sections (ml-card-grid, ml-product-scroller,
// ml-category-carousel). Server only.

/** In-stock products with a photo behind a catalogue link: a collection or a /search?q= link. */
export function linkProducts(link: string, limit = 24): Product[] {
  let list: Product[] = [];
  const col = link.match(/^\/collections\/([^/?#]+)/);
  if (col) list = collectionProducts(col[1], 120);
  else {
    const q = link.match(/^\/search\?q=([^&]+)/);
    if (q) list = searchProducts(decodeURIComponent(q[1].replace(/\+/g, ' ')));
  }
  return list.filter((p) => isAvailable(p) && featuredImage(p)).slice(0, limit);
}

/** First product behind a link whose photo hasn't been used yet on this card (so a quad shows 4 different photos). */
export function pickProduct(link: string, used: Set<string>): Product | undefined {
  const p = linkProducts(link).find((x) => !used.has(x.handle));
  if (p) used.add(p.handle);
  return p;
}

/** Percent off for products on sale, else 0. */
export function discountPct(p: Product): number {
  const price = productPrice(p);
  const compare = productCompareAt(p);
  return compare > price ? savingPct(price, compare) : 0;
}

/** Products of a collection for a home row, optionally ordered by biggest discount (deals). */
export function rowProducts(handle: string, count: number, sort: 'manual' | 'discount' = 'manual'): Product[] {
  const list = collectionProducts(handle, sort === 'discount' ? undefined : 200).filter((p) => isAvailable(p) && featuredImage(p));
  if (sort === 'discount') list.sort((a, b) => discountPct(b) - discountPct(a));
  return list.slice(0, count);
}
