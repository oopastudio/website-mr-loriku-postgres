import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TemplatePage } from '@/components/TemplatePage';
import { getProduct } from '@/lib/catalog';
import { stripHtml } from '@/lib/format';

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = getProduct((await params).handle);
  if (!p) return {};
  return {
    title: p.title,
    description: stripHtml(p.body_html).slice(0, 160) || undefined,
    openGraph: p.images[0] ? { images: [p.images[0].src] } : undefined,
  };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const { handle } = await params;
  const product = getProduct(handle);
  if (!product) notFound();
  return <TemplatePage type="product" context={{ path: `/products/${handle}`, searchParams: await searchParams, product }} />;
}
