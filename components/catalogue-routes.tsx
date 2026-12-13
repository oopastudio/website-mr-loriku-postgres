import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { INDUSTRIES, KITS } from '@/components/sections/ml-industries';
import { TemplatePage } from '@/components/TemplatePage';
import { collectionProducts, getCollection, getProduct } from '@/lib/catalog';
import { stripHtml } from '@/lib/format';
import type { Collection, Product } from '@/lib/types';

// The product, collection and industry pages, shared by two routes each (pre-production test #6, 13 Dec 2026):
// - app/(public)/<kind>/[key]: the plain address, built once and cached (ISR, rebuilt after catalogue changes and
//   at least once a minute), so it never reads the query string;
// - app/(public)/with-query/<kind>/[key]: the same page with filters, sorting or ?variant=, rendered per request.
//   middleware.ts sends an address with such a query there (the address bar doesn't change).

export type Query = Record<string, string | string[] | undefined>;

/* ---------------------------------------------------------------- products */

export function productMetadata(handle: string): Metadata {
  const p = getProduct(handle);
  if (!p) return {};
  return {
    title: p.title,
    description: stripHtml(p.body_html).slice(0, 160) || undefined,
    openGraph: p.images[0] ? { images: [p.images[0].src] } : undefined,
  };
}

export function ProductRoute({ handle, query }: { handle: string; query: Query }) {
  const product = getProduct(handle);
  if (!product) notFound();
  return <TemplatePage type="product" context={{ path: `/products/${handle}`, searchParams: query, product }} />;
}

/* ---------------------------------------------------------------- collections */

export function collectionMetadata(handle: string): Metadata {
  const c = getCollection(handle);
  return c ? { title: c.title, description: stripHtml(c.description).slice(0, 160) || undefined } : {};
}

export function CollectionRoute({ handle, query }: { handle: string; query: Query }) {
  const collection = getCollection(handle);
  if (!collection) notFound();
  // ?view=industry renders templates/collection.industry.json, like Shopify's alternate template views.
  const view = typeof query.view === 'string' ? query.view : null;
  // industry pages moved to /industries/<key>, with filters (Han, 7 Dec 2026)
  const ind = view === 'industry' ? INDUSTRIES.find((i) => i.collection === handle) : undefined;
  if (ind) redirect(`/industries/${ind.key}`);
  return <TemplatePage type="collection" suffix={view} context={{ path: `/collections/${handle}`, searchParams: query, collection }} />;
}

/* ---------------------------------------------------------------- industries */

// (Han, 7 Dec 2026) An industry page: the hero, then every product of its suggested kit (all its kit
// collections together) in the collection grid with the same filters and sorting as other product pages.
// The kit's collections are the category links in the filter column. Renders templates/collection.industry.json.

const findIndustry = (key: string) => INDUSTRIES.find((i) => i.key === key);

export function industryMetadata(key: string): Metadata {
  const i = findIndustry(key);
  return i ? { title: i.title, description: i.intro } : {};
}

export function IndustryRoute({ industryKey: key, query }: { industryKey: string; query: Query }) {
  const industry = findIndustry(key);
  if (!industry) notFound();
  const kits = KITS.filter((k) => k.industry === key && getCollection(k.collection));
  const seen = new Set<string>();
  const products: Product[] = [];
  for (const k of kits)
    for (const p of collectionProducts(k.collection))
      if (!seen.has(p.handle)) {
        seen.add(p.handle);
        products.push(p);
      }
  const base = getCollection(industry.collection);
  const collection: Collection = {
    id: base?.id ?? 0,
    title: industry.title,
    handle: industry.collection,
    description: industry.intro,
    published_at: base?.published_at ?? '',
    image: base?.image ?? null,
    products_count: products.length,
    product_handles: products.map((p) => p.handle),
  };
  const path = `/industries/${key}`;
  return (
    <TemplatePage
      type="collection"
      suffix="industry"
      context={{
        path,
        searchParams: query,
        collection,
        listing: { products, path, categories: kits.map((k) => ({ title: k.title, url: `/collections/${k.collection}` })) },
      }}
    />
  );
}
