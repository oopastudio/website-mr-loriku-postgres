import { getCollection } from '@/lib/catalog';
import { cx, imageUrl, money, priceText } from '@/lib/format';
import type { SectionProps } from './registry';
import { SaveButton, calmTitle, featuredImage, priceVaries, productCompareAt, productPrice } from './ml-home-shared';
import { discountPct, rowProducts } from './home-picks';
import { Scroller } from './ml-scroller.client';

// Amazon-style product row: heading with a "See all" link, then a sideways-scrolling row of products.
// Settings: heading, collection, sort (manual | discount), count, link_label, tint,
// style ("cards": price-led product cards; "tiles": Myer deal tiles, a tall photo with a big
// "83% OFF" headline and the product name under it).
export default function MlProductScroller({ section }: SectionProps) {
  const s = section.settings ?? {};
  const c = s.collection ? getCollection(s.collection) : undefined;
  if (!c) return null;
  const products = rowProducts(c.handle, s.count || 16, s.sort === 'discount' ? 'discount' : 'manual');
  if (!products.length) return null;
  const heading = s.heading || c.title;

  return (
    <div className={cx('ml-sec ml-row', s.tint && 'ml-tint')}>
      <div className="ml-wrap">
        <div className="ml-row__head">
          <h2 className="ml-title ml-myer-heading">{heading}</h2>
          <a className="ml-row__all" href={`/collections/${c.handle}`}>
            {s.link_label || 'See all'}
          </a>
        </div>
        <Scroller label={heading} className={s.style === 'tiles' ? 'ml-dealtiles' : undefined}>
          {products.map((p) => {
            const pct = discountPct(p);
            const img = featuredImage(p)!;
            if (s.style === 'tiles') {
              return (
                <li key={p.handle} className="ml-dealtile">
                  <a className="ml-dealtile__card" href={`/products/${p.handle}`}>
                    <span className="ml-dealtile__img">
                      <img src={imageUrl(img.src, 600)} alt="" loading="lazy" width={600} height={800} />
                    </span>
                    <span className="ml-dealtile__headline">{pct ? `${pct}% off` : priceText(productPrice(p))}</span>
                    <span className="ml-dealtile__text">
                      {calmTitle(p.title)}
                      {pct ? ` · now ${priceText(productPrice(p))}` : ''}
                    </span>
                  </a>
                  <SaveButton product={p} title={calmTitle(p.title)} />
                </li>
              );
            }
            return (
              <li key={p.handle} className="ml-row__item">
                <a className="ml-row__card" href={`/products/${p.handle}`}>
                  <span className="ml-row__img">
                    <img src={imageUrl(img.src, 400)} alt="" loading="lazy" width={400} height={400} />
                  </span>
                  {pct ? (
                    <span className="ml-row__deal">
                      <span className="ml-row__pct">{pct}% off</span>
                      <span className="ml-row__deal-label">Deal</span>
                    </span>
                  ) : null}
                  <span className="ml-row__price">
                    {priceVaries(p) && !pct ? 'From ' : ''}
                    {priceText(productPrice(p))}
                    {pct ? <s>{money(productCompareAt(p))}</s> : null}
                  </span>
                  <span className="ml-row__name">{calmTitle(p.title)}</span>
                </a>
                <SaveButton product={p} title={calmTitle(p.title)} />
              </li>
            );
          })}
        </Scroller>
      </div>
    </div>
  );
}
