import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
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
  return <TemplatePage type="collection" suffix={view} context={{ path: `/collections/${handle}`, searchParams: sp, collection }} />;
}
