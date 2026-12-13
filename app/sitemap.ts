import type { MetadataRoute } from 'next';
import { INDUSTRIES } from '@/components/sections/ml-industries';
import { allCollections, allPages, allProducts } from '@/lib/catalog';

// /sitemap.xml (pre-production test 13 Dec 2026, finding 16): home, collections, active products (the shop's
// catalogue only holds active ones), content pages and industry pages. Built per request, because the catalogue
// is loaded from the database when the server starts.
export const dynamic = 'force-dynamic';

const site = () => (process.env.SITE_URL ?? 'https://mrloriku.com').replace(/\/$/, '');
const day = (v?: string | null) => {
  const d = v ? new Date(v) : null;
  return d && !isNaN(d.getTime()) ? d : undefined;
};

export default function sitemap(): MetadataRoute.Sitemap {
  const base = site();
  const url = (path: string, lastModified?: Date): MetadataRoute.Sitemap[number] => ({ url: `${base}${path}`, ...(lastModified ? { lastModified } : {}) });
  return [
    url('/'),
    url('/collections'),
    url('/collections/all'),
    ...allCollections().map((c) => url(`/collections/${encodeURIComponent(c.handle)}`, day(c.published_at))),
    ...allProducts().map((p) => url(`/products/${encodeURIComponent(p.handle)}`, day(p.published_at))),
    // Pages with something on them (a template or a body); the empty Shopify leftovers are left out
    ...allPages().filter((p) => p.template || p.body.trim()).map((p) => url(`/pages/${encodeURIComponent(p.handle)}`)),
    ...INDUSTRIES.map((i) => url(`/industries/${encodeURIComponent(i.key)}`)),
  ];
}
