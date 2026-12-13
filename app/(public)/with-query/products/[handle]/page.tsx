import type { Metadata } from 'next';
import { productMetadata, ProductRoute, type Query } from '@/components/catalogue-routes';

// /products/<handle> with a query string, rendered per request (middleware.ts rewrites to here; the address bar keeps
// the plain address). The plain address is the cached page in app/(public)/products/[handle].
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ handle: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return productMetadata((await params).handle);
}

export default async function ProductWithQueryPage({ params, searchParams }: Props) {
  return <ProductRoute handle={(await params).handle} query={await searchParams} />;
}
