import { NextResponse, type NextRequest } from 'next/server';
import { allCollections, searchProducts } from '@/lib/catalog';
import type { Product } from '@/lib/types';

// Predictive search for the ml-search panel (replaces Shopify's /search/suggest.json).
// GET /api/search?q=hard+hat -> { queries, collections, products } in the shape the panel renders.

export type SearchSuggestion = {
  queries: { text: string; url: string }[];
  collections: { title: string; url: string }[];
  products: {
    title: string;
    url: string;
    vendor: string;
    price: string;
    compare_at_price_max: string;
    image: string | null;
  }[];
};

const LIMIT = 10;
const searchUrl = (q: string) => `/search?q=${encodeURIComponent(q).replace(/%20/g, '+')}&type=product`;

function productJson(p: Product) {
  const prices = p.variants.map((v) => parseFloat(v.price)).filter((n) => n > 0); // $0 = price not set: "0.00"
  const compares = prices.length ? p.variants.map((v) => parseFloat(v.compare_at_price ?? '0') || 0) : [];
  return {
    title: p.title,
    url: `/products/${p.handle}`,
    vendor: p.vendor,
    price: (prices.length ? Math.min(...prices) : 0).toFixed(2),
    compare_at_price_max: Math.max(0, ...compares).toFixed(2),
    image: p.images[0]?.src ?? null,
  };
}

export function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (!q) return NextResponse.json({ queries: [], collections: [], products: [] } satisfies SearchSuggestion);
  const ql = q.toLowerCase();

  // Available products first, like resources[options][unavailable_products]=last
  const found = searchProducts(q);
  const available = (p: Product) => p.variants.some((v) => v.available);
  const products = [...found.filter(available), ...found.filter((p) => !available(p))].slice(0, LIMIT).map(productJson);

  const collections = allCollections()
    .filter((c) => c.title.toLowerCase().includes(ql))
    .slice(0, LIMIT)
    .map((c) => ({ title: c.title, url: `/collections/${c.handle}` }));

  // Query suggestions: product types and tags that contain what was typed
  const terms = new Map<string, string>();
  for (const p of found.length ? found : searchProducts(q.split(/\s+/)[0] ?? q)) {
    for (const t of [p.product_type, ...p.tags]) {
      const text = (t ?? '').trim();
      if (text && text.toLowerCase().includes(ql) && !terms.has(text.toLowerCase())) terms.set(text.toLowerCase(), text.toLowerCase());
    }
    if (terms.size >= LIMIT) break;
  }
  const queries = [...terms.values()].slice(0, LIMIT).map((text) => ({ text, url: searchUrl(text) }));

  return NextResponse.json({ queries, collections, products } satisfies SearchSuggestion);
}
