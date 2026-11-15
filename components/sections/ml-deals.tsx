import { getCollection } from '@/lib/catalog';
import { money, priceText } from '@/lib/format';
import type { Product } from '@/lib/types';
import type { SectionProps } from './registry';
import {
  ProductImg,
  SaveButton,
  calmTitle,
  featuredImage,
  isAvailable,
  liquidCollectionProducts,
  priceVaries,
  productCompareAt,
  productPrice,
  savingPct,
  stockClass,
  stockLabel,
} from './ml-home-shared';

// Port of sections/ml-deals.liquid (+ snippets/ml-deal-styles, whose CSS is global): in-stock products
// from the sale collection, biggest saving first. The heading carries the real top saving.

/** One big card (shared by ml-deals and ml-featured). */
export function DealItem({ product: p, pct }: { product: Product; pct: number | null }) {
  const t = calmTitle(p.title);
  const img = featuredImage(p);
  const price = productPrice(p);
  const compare = productCompareAt(p);
  const onSale = pct !== null;
  const stock = stockLabel(p);
  return (
    <li className="ml-deals__item">
      <a className="ml-deals__card" href={`/products/${p.handle}`}>
        <span className="ml-deals__media">
          {img ? <ProductImg image={img} max={800} widths={[300, 500, 800]} sizes="(min-width: 990px) 25vw, 70vw" alt={img.alt || t} /> : null}
          {onSale ? <span className="ml-deals__badge">&minus;{pct}%</span> : null}
        </span>
        <span className="ml-deals__name">{t}</span>
        {p.vendor ? <span className="ml-deals__brand">{p.vendor}</span> : null}
        <span className="ml-deals__price">
          <span className={onSale ? 'ml-deals__now' : 'ml-deals__now ml-deals__now--regular'}>
            {priceVaries(p) ? 'From ' : ''}
            {priceText(price)}
          </span>
          {onSale ? <s>{money(compare)}</s> : null}
        </span>
        <span className={stockClass(stock)}>{stock}</span>
      </a>
      <SaveButton product={p} title={t} />
    </li>
  );
}

export default function MlDeals({ section }: SectionProps) {
  const s = section.settings ?? {};
  const c = s.collection ? getCollection(s.collection) : undefined;
  const per: number = s.count || 8;

  // Rank by saving, biggest first (ties: later collection position first, as the Liquid's reversed string sort)
  const ranked = (c ? liquidCollectionProducts(c.handle) : [])
    .map((p, index) => ({ p, index, price: productPrice(p), compare: productCompareAt(p) }))
    .filter((r) => isAvailable(r.p) && r.compare > r.price)
    .map((r) => ({ ...r, pct: savingPct(r.price, r.compare) }))
    .sort((a, b) => b.pct - a.pct || String(b.index).localeCompare(String(a.index)));

  if (!c || ranked.length === 0) return null;
  const top = ranked[0].pct;
  const hid = `ml-deals-h-${section.id}`;

  return (
    <section className="ml-deals" aria-labelledby={hid}>
      <div className="ml-deals__wrap">
        <div className="ml-deals__head">
          <div>
            <h2 className="ml-deals__heading" id={hid}>
              {s.heading}
              <span className="ml-deals__upto">, up to {top}% off</span>
            </h2>
            {s.text ? <p className="ml-deals__text">{s.text}</p> : null}
          </div>
          <a className="ml-deals__all" href={`/collections/${c.handle}`}>
            {s.link_label || 'Shop all deals'}
          </a>
        </div>

        <ul className="ml-deals__grid list-unstyled" role="list">
          {ranked.slice(0, per).map((r) => (
            <DealItem key={r.p.handle} product={r.p} pct={r.pct} />
          ))}
        </ul>
      </div>
    </section>
  );
}
