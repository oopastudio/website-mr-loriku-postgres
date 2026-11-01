import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TemplatePage } from '@/components/TemplatePage';
import { getPage } from '@/lib/catalog';

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = getPage((await params).handle);
  return page ? { title: page.title } : {};
}

export default async function ContentPage({ params, searchParams }: Props) {
  const { handle } = await params;
  const page = getPage(handle);
  if (!page) notFound();
  return <TemplatePage type="page" suffix={page.template} context={{ path: `/pages/${handle}`, searchParams: await searchParams, page }} />;
}
