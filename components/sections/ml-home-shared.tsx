import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { getCollection, getProducts } from '@/lib/catalog';
import { imageUrl, money, srcSet } from '@/lib/format';
import type { Product, ProductImage } from '@/lib/types';

// Shared helpers for the home page sections (ml-deals, ml-featured, ml-product-rail,
// ml-collection-banners, ml-industry-tabs, ml-editorial). Server only.

// ---------- Product values that Liquid exposes on `product` ----------

const num = (v: string | null | undefined) => (v == null || v === '' ? 0 : parseFloat(v));

// A $0 variant price means the price isn't set yet (lib/format.ts hasPrice): left out of the lowest
// price, and a product with no price at all shows "Price on request" via priceText().
const setPrices = (p: Product) => p.variants.map((v) => num(v.price)).filter((n) => n > 0);

/** product.price (lowest variant price; 0 when no variant has a price) */
export const productPrice = (p: Product) => (setPrices(p).length ? Math.min(...setPrices(p)) : 0);

/** product.compare_at_price (compare_at_price_min: lowest compare-at price among variants that have one) */
export function productCompareAt(p: Product): number {
  if (!productPrice(p)) return 0;
  const values = p.variants.map((v) => num(v.compare_at_price)).filter((n) => n > 0);
  return values.length ? Math.min(...values) : 0;
}

/** product.price_varies */
export function priceVaries(p: Product): boolean {
  const prices = setPrices(p);
  return prices.length > 1 && Math.min(...prices) !== Math.max(...prices);
}

/** product.available */
export const isAvailable = (p: Product) => p.variants.some((v) => v.available);

/** product.featured_image */
export const featuredImage = (p: Product): ProductImage | undefined =>
  [...p.images].sort((a, b) => a.position - b.position)[0];

/** All-caps supplier titles read as shouting; keep normal titles as they are ({{ t | downcase | capitalize }}). */
export function calmTitle(title: string): string {
  if (title !== title.toUpperCase()) return title;
  const lower = title.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Stock label used on the home page cards. The Liquid sums inventory_quantity for variants tracked by
 * Shopify (In stock > 10, Low stock 1..10, Back order 0). The public catalogue export has no inventory
 * fields, so every product is untracked here and shows "In stock", as Liquid does for untracked products.
 */
export function stockLabel(p: Product): 'In stock' | 'Low stock' | 'Back order' {
  let tracked = false;
  let qty = 0;
  for (const v of p.variants as (Product['variants'][number] & { inventory_management?: string; inventory_quantity?: number })[]) {
    if (v.inventory_management === 'shopify') {
      tracked = true;
      if ((v.inventory_quantity ?? 0) > 0) qty += v.inventory_quantity ?? 0;
    }
  }
  if (!tracked || qty > 10) return 'In stock';
  if (qty > 0) return 'Low stock';
  return 'Back order';
}

/** Liquid's {% for p in collection.products %} (default page size 50). */
export function liquidCollectionProducts(handle: string | undefined | null): Product[] {
  if (!handle) return [];
  const c = getCollection(handle);
  if (!c) return [];
  return getProducts(c.product_handles.slice(0, 50));
}

/** percent saved, as the Liquid: 100 - round(price * 100 / compare_at) */
export const savingPct = (price: number, compareAt: number) => 100 - Math.round((price * 100) / compareAt);

// ---------- Images ----------

/**
 * {{ image | image_url: width: max | image_tag: widths: '...', sizes: '...' }} for a product image (Shopify CDN).
 * The width attribute is capped at the original width, like Shopify does.
 */
export function ProductImg({
  image,
  max,
  widths,
  sizes,
  alt,
  lazy = true,
}: {
  image: ProductImage;
  max: number;
  widths: number[];
  sizes: string;
  alt: string;
  lazy?: boolean;
}) {
  const w = Math.min(max, image.width || max);
  const h = image.width && image.height ? Math.round((w * image.height) / image.width) : undefined;
  return (
    <img
      src={imageUrl(image.src, max)}
      alt={alt}
      srcSet={srcSet(image.src, widths.filter((x) => !image.width || x <= image.width))}
      width={w}
      height={h}
      loading={lazy ? 'lazy' : undefined}
      sizes={sizes}
    />
  );
}

const PUBLIC = path.join(process.cwd(), 'public');
const sizeCache = new Map<string, { width: number; height: number } | null>();

/** Pixel size of a local JPEG/PNG under public/ (for width/height attributes); null if unknown. */
export function localImageSize(publicPath: string): { width: number; height: number } | null {
  if (sizeCache.has(publicPath)) return sizeCache.get(publicPath)!;
  let result: { width: number; height: number } | null = null;
  try {
    const buf = fs.readFileSync(path.join(PUBLIC, decodeURIComponent(publicPath)));
    if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
      result = { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    } else if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) break;
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          result = { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
          break;
        }
        i += 2 + len;
      }
    }
  } catch {
    result = null;
  }
  sizeCache.set(publicPath, result);
  return result;
}

/** Whether a file exists under public/. */
export function publicFileExists(publicPath: string): boolean {
  try {
    return fs.statSync(path.join(PUBLIC, decodeURIComponent(publicPath))).isFile();
  } catch {
    return false;
  }
}

/**
 * {{ shop_image | image_url: width: max | image_tag: ... }} for a local shop image (public/shop-images).
 * Local files are not resized, so there is no srcset; width/height follow Shopify (capped at max).
 */
export function ShopImg({
  src,
  max,
  sizes,
  alt,
  className,
  lazy = true,
}: {
  src: string;
  max: number;
  sizes: string;
  alt: string;
  className?: string;
  lazy?: boolean;
}) {
  const size = localImageSize(src);
  const w = size ? Math.min(max, size.width) : max;
  const h = size ? Math.round((w * size.height) / size.width) : undefined;
  return <img src={src} alt={alt} width={w} height={h} loading={lazy ? 'lazy' : undefined} sizes={sizes} className={className} />;
}

// ---------- Save heart (snippets/ml-commerce handles [data-ml-save] clicks site-wide) ----------

export function SaveButton({ product, title }: { product: Product; title: string }) {
  const img = featuredImage(product);
  return (
    <button
      type="button"
      className="ml-save"
      data-ml-save=""
      data-handle={product.handle}
      data-title={title}
      data-url={`/products/${product.handle}`}
      data-image={img ? imageUrl(img.src, 600) : ''}
      data-price={money(productPrice(product))}
      aria-pressed="false"
      aria-label="Add to favorites"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
      </svg>
    </button>
  );
}

/** {{ stock | handleize }} */
export const stockClass = (stock: string) => `ml-stock ml-stock--${stock.toLowerCase().replace(/\s+/g, '-')}`;
