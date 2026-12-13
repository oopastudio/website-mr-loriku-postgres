import type { Metadata } from 'next';
import { industryMetadata, IndustryRoute } from '@/components/catalogue-routes';

// Cached page (ISR); filters, sorting and paging are served by with-query/industries/[key] (see middleware.ts).
export const revalidate = 60;
export const generateStaticParams = async () => []; // built on first visit, then cached

type Props = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return industryMetadata((await params).key);
}

export default async function IndustryPage({ params }: Props) {
  return <IndustryRoute industryKey={(await params).key} query={{}} />;
}
