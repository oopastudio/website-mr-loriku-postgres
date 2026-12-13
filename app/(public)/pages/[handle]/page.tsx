import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TemplatePage } from '@/components/TemplatePage';
import { getPage } from '@/lib/catalog';

// Cached page (ISR): no page section reads the query string, so every address shares one cached copy.
export const revalidate = 60;
export const generateStaticParams = async () => []; // built on first visit, then cached

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = getPage((await params).handle);
  return page ? { title: page.title } : {};
}

export default async function ContentPage({ params }: Props) {
  const { handle } = await params;
  const page = getPage(handle);
  if (!page) notFound();
  return <TemplatePage type="page" suffix={page.template} context={{ path: `/pages/${handle}`, searchParams: {}, page }} />;
}
