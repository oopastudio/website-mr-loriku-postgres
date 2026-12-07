import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { INDUSTRIES } from '@/components/sections/ml-industries';
import { TemplatePage } from '@/components/TemplatePage';
import { getCollection } from '@/lib/catalog';
import { stripHtml } from '@/lib/format';

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = getCollection((await params).handle);
  return c ? { title: c.title, description: stripHtml(c.description).slice(0, 160) || undefined } : {};
}

export default async function CollectionPage({ params, searchParams }: Props) {
  const { handle } = await params;
  const collection = getCollection(handle);
  if (!collection) notFound();
  const sp = await searchParams;
  // ?view=industry renders templates/collection.industry.json, like Shopify's alternate template views.
  const view = typeof sp.view === 'string' ? sp.view : null;
  // industry pages moved to /industries/<key>, with filters (Han, 7 Dec 2026)
  const ind = view === 'industry' ? INDUSTRIES.find((i) => i.collection === handle) : undefined;
  if (ind) redirect(`/industries/${ind.key}`);
  return <TemplatePage type="collection" suffix={view} context={{ path: `/collections/${handle}`, searchParams: sp, collection }} />;
}
