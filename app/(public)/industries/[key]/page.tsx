import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TemplatePage } from '@/components/TemplatePage';
import { INDUSTRIES, KITS } from '@/components/sections/ml-industries';
import { collectionProducts, getCollection } from '@/lib/catalog';
import type { Collection, Product } from '@/lib/types';

// (Han, 7 Dec 2026) An industry page: the hero, then every product of its suggested kit (all its kit
// collections together) in the collection grid with the same filters and sorting as other product pages.
// The kit's collections are the category links in the filter column. Renders templates/collection.industry.json.

type Props = { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const find = (key: string) => INDUSTRIES.find((i) => i.key === key);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const i = find((await params).key);
  return i ? { title: i.title, description: i.intro } : {};
}

export default async function IndustryPage({ params, searchParams }: Props) {
  const { key } = await params;
  const industry = find(key);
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
        searchParams: await searchParams,
        collection,
        listing: { products, path, categories: kits.map((k) => ({ title: k.title, url: `/collections/${k.collection}` })) },
      }}
    />
  );
}
