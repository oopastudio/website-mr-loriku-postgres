import type { Metadata } from 'next';
import { collectionMetadata, CollectionRoute } from '@/components/catalogue-routes';

// Cached page (ISR); filters, sorting and paging are served by with-query/collections/[handle] (see middleware.ts).
export const revalidate = 60;
export const generateStaticParams = async () => []; // built on first visit, then cached

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return collectionMetadata((await params).handle);
}

export default async function CollectionPage({ params }: Props) {
  return <CollectionRoute handle={(await params).handle} query={{}} />;
}
