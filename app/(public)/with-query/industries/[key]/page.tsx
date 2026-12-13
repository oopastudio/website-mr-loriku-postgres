import type { Metadata } from 'next';
import { industryMetadata, IndustryRoute, type Query } from '@/components/catalogue-routes';

// /industries/<key> with a query string, rendered per request (middleware.ts rewrites to here; the address bar keeps
// the plain address). The plain address is the cached page in app/(public)/industries/[key].
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ key: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return industryMetadata((await params).key);
}

export default async function IndustryWithQueryPage({ params, searchParams }: Props) {
  return <IndustryRoute industryKey={(await params).key} query={await searchParams} />;
}
