import { NextResponse } from 'next/server';
import { getProducts } from '@/lib/catalog';
import { imageUrl } from '@/lib/format';

// Current details for a list of products (?handles=a,b,c), used by the favorites page so saved items
// show today's price and stock instead of what they were when saved.
export function GET(req: Request) {
  const handles = (new URL(req.url).searchParams.get('handles') ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 60);
  const products = getProducts(handles).map((p) => {
    const all = p.variants.map((v) => parseFloat(v.price));
    const prices = all.some((n) => n > 0) ? all.filter((n) => n > 0) : all; // $0 = price not set
    const compares = p.variants.map((v) => parseFloat(v.compare_at_price ?? '0')).filter((n) => n > 0);
    const price = Math.min(...prices);
    const compareAt = compares.length ? Math.min(...compares) : 0;
    const single = p.variants.length === 1 ? p.variants[0] : null;
    const img = [...p.images].sort((a, b) => a.position - b.position)[0];
    return {
      handle: p.handle,
      title: p.title,
      url: `/products/${p.handle}`,
      image: img ? imageUrl(img.src, 600) : '',
      price,
      priceVaries: Math.max(...prices) !== price,
      compareAt: compareAt > price ? compareAt : null,
      available: p.variants.some((v) => v.available),
      // Products without options can go straight into the cart from the favorites page
      variant: single && single.available && parseFloat(single.price) > 0 ? { id: single.id, sku: single.sku, title: single.title === 'Default Title' ? null : single.title } : null,
    };
  });
  return NextResponse.json({ products });
}
