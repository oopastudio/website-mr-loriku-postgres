// Helpers that replace Liquid filters. Safe to use in server and client components.

const SHOP_IMAGES = '/shop-images/';

/** Theme setting links: "shopify://collections/x" -> "/collections/x". */
export function resolveLink(url?: string | null): string {
  if (!url) return '';
  const m = url.match(/^shopify:\/\/(collections|products|pages|blogs)\/(.+)$/);
  if (m) return `/${m[1]}/${m[2]}`;
  if (url === 'shopify://collections') return '/collections';
  if (url === 'shopify://search') return '/search';
  return url;
}

/** Image picker values: "shopify://shop_images/x.jpg" -> "/shop-images/x.jpg". */
export function settingImage(value?: string | null): string | null {
  if (!value) return null;
  if (value.startsWith('shopify://shop_images/')) return SHOP_IMAGES + value.slice('shopify://shop_images/'.length);
  return value;
}

/** {{ 'file' | asset_url }} */
export const assetUrl = (file: string) => `/assets/${file}`;

/** {{ src | image_url: width: n }} for Shopify CDN images; local images pass through. */
export function imageUrl(src: string | null | undefined, width?: number): string {
  if (!src) return '';
  if (!width || !/cdn\.shopify\.com|\/cdn\/shop\//.test(src)) return src;
  const u = new URL(src.startsWith('//') ? `https:${src}` : src);
  u.searchParams.set('width', String(width));
  return u.toString();
}

export function srcSet(src: string, widths: number[]): string | undefined {
  if (!/cdn\.shopify\.com|\/cdn\/shop\//.test(src)) return undefined;
  return widths.map((w) => `${imageUrl(src, w)} ${w}w`).join(', ');
}

/** Store currency is USD; matches the theme's money format "${{amount}}". */
export function money(amount: string | number | null | undefined): string {
  const n = typeof amount === 'string' ? parseFloat(amount) : amount ?? 0;
  // The minus goes before the dollar sign: -$9.99, not $-9.99 (29 Nov test, R2-L6)
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A $0 price in the catalogue means the price isn't set yet: the shop shows "Price on request"
 *  and doesn't sell that variant (customers ask for a quote instead). */
export const PRICE_ON_REQUEST = 'Price on request';
export const hasPrice = (amount: string | number | null | undefined): boolean =>
  (typeof amount === 'string' ? parseFloat(amount) : amount ?? 0) > 0;
/** money(), or "Price on request" for a $0 catalogue price. */
export const priceText = (amount: string | number | null | undefined): string => (hasPrice(amount) ? money(amount) : PRICE_ON_REQUEST);

export function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function truncateWords(text: string, words: number): string {
  const parts = text.split(/\s+/);
  return parts.length <= words ? text : parts.slice(0, words).join(' ') + '…';
}

export const handleize = (s: string) =>
  s.toLowerCase().replace(/['"]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Page type for <body data-page>, so shared parts (header, footer) can be styled per page type. */
export function pageKind(path: string): string {
  if (path.startsWith('/products/')) return 'product';
  if (path.startsWith('/account')) return 'account';
  if (path.startsWith('/collections') || path.startsWith('/industries/')) return 'collection';
  if (path === '/') return 'index';
  return 'other';
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** A stored phone number for reading: Timor-Leste mobiles as "+670 7723 4567", others left as stored. */
export function phone(p: string | null | undefined): string {
  if (!p) return '';
  const d = p.replace(/[^\d+]/g, '');
  const m = d.match(/^\+670(\d{4})(\d{4})$/);
  return m ? `+670 ${m[1]} ${m[2]}` : p;
}
