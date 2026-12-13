import type { Metadata } from 'next';
import { productMetadata, ProductRoute } from '@/components/catalogue-routes';

// Cached page (ISR); the address with ?variant= is served by with-query/products/[handle] (see middleware.ts).
export const revalidate = 60;
export const generateStaticParams = async () => []; // built on first visit, then cached

type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return productMetadata((await params).handle);
}

export default async function ProductPage({ params }: Props) {
  return <ProductRoute handle={(await params).handle} query={{}} />;
}
