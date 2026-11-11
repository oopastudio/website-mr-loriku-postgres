import { getCollection } from '@/lib/catalog';
import { cx, money, priceText } from '@/lib/format';
import type { SectionProps } from './registry';
import {
  ProductImg,
  SaveButton,
  featuredImage,
  isAvailable,
  liquidCollectionProducts,
  priceVaries,
  productCompareAt,
  productPrice,
  stockClass,
  stockLabel,
} from './ml-home-shared';

// Port of sections/ml-product-rail.liquid: heading with a View all link, then in-stock products from one
// collection in the home page card style (ml-cb__card) with brand, stock badge and save heart.
// Its inline <style> is in app/styles/theme-inline.css.
export default function MlProductRail({ section }: SectionProps) {
  const s = section.settings ?? {};
  const c = s.collection ? getCollection(s.collection) : undefined;
  if (!c) return null;
  const per: number = s.count || 8;
  const products = liquidCollectionProducts(c.handle).filter(isAvailable).slice(0, per);

  return (
    <div className={cx('ml-sec ml-rail-sec', s.tint && 'ml-tint')}>
      <div className="ml-wrap">
        <div className="ml-rail__head">
          <h2 className="ml-title">{s.heading || c.title}</h2>
          <a className="ml-rail__all" href={`/collections/${c.handle}`}>
            {s.link_label || 'View all'}
          </a>
        </div>
        <ul className={`ml-rail__list ml-rail__list--${s.columns} list-unstyled`} role="list">
          {products.map((p) => {
            const img = featuredImage(p);
            const price = productPrice(p);
            const compare = productCompareAt(p);
            const sale = compare > price;
            const stock = stockLabel(p);
            return (
              <li key={p.handle} className="ml-rail__item">
                <a className="ml-cb__card" href={`/products/${p.handle}`}>
                  <span className="ml-cb__media">
                    {img ? (
                      <ProductImg image={img} max={800} widths={[300, 500, 800]} sizes="(min-width: 990px) 22vw, 45vw" alt={img.alt || p.title} />
                    ) : null}
                    {sale ? <span className="ml-cb__badge">Sale</span> : null}
                  </span>
                  {p.vendor ? <span className="ml-rail__brand">{p.vendor}</span> : null}
                  <span className="ml-cb__name">{p.title}</span>
                  <span className="ml-cb__price">
                    <span className={sale ? 'ml-cb__now' : undefined}>
                      {priceVaries(p) ? 'From ' : ''}
                      {priceText(price)}
                    </span>
                    {sale ? <s>{money(compare)}</s> : null}
                  </span>
                  <span className={stockClass(stock)}>{stock}</span>
                </a>
                <SaveButton product={p} title={p.title} />
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
