import { NextResponse } from 'next/server';
import { searchProducts } from '@/lib/catalog';
import type { Product } from '@/lib/types';

// Product search for the quote builder (replaces Shopify's /search/suggest.json + /products/x.js).
// GET /api/quote/search?q=polo -> { products: QuoteProduct[] } (8 max, available first).
export type QuoteProduct = {
  id: number;
  handle: string;
  title: string;
  vendor: string;
  featured_image: string | null;
  options: { name: string; values: string[] }[];
  variants: { id: number; sku: string | null; options: string[]; featured_image: string | null }[];
};

function toQuoteProduct(p: Product): QuoteProduct {
  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    vendor: p.vendor,
    featured_image: p.images[0]?.src ?? null,
    options: p.options.map((o) => ({ name: o.name, values: o.values })),
    variants: p.variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      options: [v.option1, v.option2, v.option3].filter((x): x is string => x != null),
      featured_image: v.featured_image?.src ?? null,
    })),
  };
}

export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ products: [] });
  const found = searchProducts(q);
  // Like resources[options][unavailable_products]=last
  const sorted = [...found.filter((p) => p.variants.some((v) => v.available)), ...found.filter((p) => !p.variants.some((v) => v.available))];
  return NextResponse.json({ products: sorted.slice(0, 8).map(toQuoteProduct) });
}
