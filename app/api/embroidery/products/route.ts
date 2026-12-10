import { NextResponse } from 'next/server';
import { getProduct, searchProducts } from '@/lib/catalog';
import { canEmbroider } from '@/lib/embroidery';
import type { Product } from '@/lib/types';

// Store items for the embroidery order flow. ?q= searches the products that can be embroidered;
// ?handle= returns one with its variants so the customer can pick colours, sizes and quantities.

const cents = (p: string | null | undefined) => (p ? Math.round(parseFloat(p) * 100) : 0);
const image = (p: Product) => p.images[0]?.src ?? null;
const RECOMMENDED = ['polo', 'hi vis polo', 'work shirt', 'chef jacket', 'scrub top', 'softshell jacket', 'hoodie', 'cap', 'vest'];

export type EmbProductHit = { handle: string; title: string; image: string | null; from: number };
export type EmbProduct = EmbProductHit & {
  productType?: string; // (Han, 3 Dec 2026: garment styles) for the preview's drawing, with the tags
  tags?: string[];
  options: string[];
  variants: { id: number; title: string; options: string[]; price: number; compareAt: number | null; sku: string | null; image: string | null; available: boolean }[];
};

export function GET(req: Request) {
  const url = new URL(req.url);
  const handle = url.searchParams.get('handle');
  if (handle) {
    const p = getProduct(handle);
    if (!p || !canEmbroider(p)) return NextResponse.json({ ok: false, error: 'That item can’t be embroidered here.' }, { status: 404 });
    const body: EmbProduct = {
      handle: p.handle,
      title: p.title,
      image: image(p),
      from: Math.min(...p.variants.map((v) => cents(v.price))),
      productType: p.product_type || '',
      tags: p.tags ?? [],
      options: p.options.map((o) => o.name),
      variants: p.variants.map((v) => ({
        id: v.id,
        title: v.title === 'Default Title' ? '' : v.title,
        options: [v.option1, v.option2, v.option3].filter((o): o is string => !!o),
        price: cents(v.price),
        compareAt: cents(v.compare_at_price) || null,
        sku: v.sku || null,
        image: v.featured_image?.src ?? null,
        available: v.available && cents(v.price) > 0,
      })),
    };
    return NextResponse.json({ ok: true, product: body });
  }
  // (Han, 10 Dec 2026) Suggestions shown before the customer searches: the first item that can be embroidered for each
  // of the garments people bring us most, one of each kind
  if (url.searchParams.get('recommended')) {
    const seen = new Set<string>();
    const hits: EmbProductHit[] = [];
    for (const term of RECOMMENDED) {
      // The cheapest of the closest few matches: an everyday garment rather than a specialist one
      const near = searchProducts(term).filter((x) => canEmbroider(x) && !seen.has(x.handle) && !/\b(pants?|trousers?|shorts)\b/i.test(x.title)).slice(0, 6);
      const p = near.sort((a, b) => Math.min(...a.variants.map((v) => cents(v.price))) - Math.min(...b.variants.map((v) => cents(v.price))))[0];
      if (!p) continue;
      seen.add(p.handle);
      hits.push({ handle: p.handle, title: p.title, image: image(p), from: Math.min(...p.variants.map((v) => cents(v.price))) });
      if (hits.length >= 8) break;
    }
    return NextResponse.json({ ok: true, hits });
  }
  const q = (url.searchParams.get('q') ?? '').slice(0, 80);
  const hits: EmbProductHit[] = searchProducts(q)
    .filter(canEmbroider)
    .slice(0, 12)
    .map((p) => ({ handle: p.handle, title: p.title, image: image(p), from: Math.min(...p.variants.map((v) => cents(v.price))) }));
  return NextResponse.json({ ok: true, hits });
}
