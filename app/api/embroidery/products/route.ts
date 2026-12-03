import { NextResponse } from 'next/server';
import { getProduct, searchProducts } from '@/lib/catalog';
import { canEmbroider } from '@/lib/embroidery';
import type { Product } from '@/lib/types';

// Store items for the embroidery order flow. ?q= searches the products that can be embroidered;
// ?handle= returns one with its variants so the customer can pick colours, sizes and quantities.

const cents = (p: string | null | undefined) => (p ? Math.round(parseFloat(p) * 100) : 0);
const image = (p: Product) => p.images[0]?.src ?? null;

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
  const q = (url.searchParams.get('q') ?? '').slice(0, 80);
  const hits: EmbProductHit[] = searchProducts(q)
    .filter(canEmbroider)
    .slice(0, 12)
    .map((p) => ({ handle: p.handle, title: p.title, image: image(p), from: Math.min(...p.variants.map((v) => cents(v.price))) }));
  return NextResponse.json({ ok: true, hits });
}
