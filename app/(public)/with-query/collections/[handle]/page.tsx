import type { Metadata } from 'next';
import { collectionMetadata, CollectionRoute, type Query } from '@/components/catalogue-routes';

// /collections/<handle> with a query string, rendered per request (middleware.ts rewrites to here; the address bar keeps
// the plain address). The plain address is the cached page in app/(public)/collections/[handle].
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return collectionMetadata((await params).handle);
}

export default async function CollectionWithQueryPage({ params, searchParams }: Props) {
  return <CollectionRoute handle={(await params).handle} query={await searchParams} />;
}
