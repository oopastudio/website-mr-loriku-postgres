import { FocusBar } from '@/components/embroidery/FocusBar';
import { EmbroideryWizard } from '@/components/embroidery/EmbroideryWizard.client';
import { embroideryPrices, storePositions } from '@/lib/embroidery';
import { MAX_ITEMS } from '@/lib/embroidery-shared';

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
  // The product page's quantity comes along (QA loop 2026-12-03, W4-1)
  const qty = Math.max(1, Math.min(MAX_ITEMS, Math.floor(Number(one(sp.qty))) || 1));
  const prices = embroideryPrices();
  return (
    <>
    <FocusBar />
    <div className="ml-sec ml-emb">
      <div className="ml-wrap ml-emb__wrap">
        <h1 className="ml-title ml-emb__title">Order embroidery</h1>
        <EmbroideryWizard prices={prices} storePositions={storePositions()} start={{ product, variant, qty }} />
      </div>
    </div>
    </>
  );
}
