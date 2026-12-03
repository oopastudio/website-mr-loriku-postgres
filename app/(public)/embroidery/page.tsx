import { EmbroideryWizard } from '@/components/embroidery/EmbroideryWizard.client';
import { embroideryPrices, storePositions } from '@/lib/embroidery';

export const metadata = {
  title: 'Order embroidery',
  description: 'Add your logo or company name to uniforms from our store, or to your own garments dropped off at our shop in Dili.',
  alternates: { canonical: '/embroidery' },
};

// The embroidery order flow (Han, 3 Dec 2026), reached from the "Start an embroidery order" button on
// /pages/embroidery and the "Add embroidery" link on product pages (?product=<handle>&variant=<id>).
export default async function EmbroideryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  const product = one(sp.product)?.slice(0, 120) ?? null;
  const variant = Number(one(sp.variant)) || null;
  const prices = embroideryPrices();
  return (
    <div className="ml-sec ml-emb">
      <div className="ml-wrap ml-emb__wrap">
        <h1 className="ml-title ml-emb__title">Order embroidery</h1>
        <EmbroideryWizard prices={prices} storePositions={storePositions()} start={{ product, variant }} />
      </div>
    </div>
  );
}
