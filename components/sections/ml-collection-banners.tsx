import type { CSSProperties } from 'react';
import { getCollection } from '@/lib/catalog';
import { cx, money, resolveLink, settingImage, priceText } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import {
  ProductImg,
  ShopImg,
  featuredImage,
  isAvailable,
  liquidCollectionProducts,
  priceVaries,
  productCompareAt,
  productPrice,
} from './ml-home-shared';

// Port of sections/ml-collection-banners.liquid: one wide photo banner per category (layout "banners"),
// optionally with 4 in-stock products and a View all button, or a grid of photo tiles (layout "tiles").

const Placeholder = () => (
  // {{ 'hero-apparel-1' | placeholder_svg_tag: 'ml-cb__img ml-cb__img--ph' }}
  <svg className="ml-cb__img ml-cb__img--ph" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 525.5 525.5" aria-hidden="true">
    <rect width="525.5" height="525.5" fill="#e9e9e9" />
  </svg>
);

export default function MlCollectionBanners({ section }: SectionProps) {
  const s = section.settings ?? {};
  const blocks = blocksOf(section).map((block) => {
    const b = block.settings ?? {};
    const c = b.collection ? getCollection(b.collection) : undefined;
    const url = resolveLink(b.link) || (c ? `/collections/${c.handle}` : '') || '/collections/all';
    const title: string = b.title || c?.title || '';
    return { id: block.id, b, c, url, title, image: settingImage(b.image) };
  });
  const tiles = s.layout === 'tiles';

  return (
    <div className={cx('ml-cb ml-sec', s.tint && 'ml-tint', tiles && 'ml-cb--tiles')}>
      {s.heading ? (
        <div className="ml-wrap ml-cb__head">
          <h2 className="ml-title">{s.heading}</h2>
          {s.link_label && s.link ? (
            <a className="ml-cb__all" href={resolveLink(s.link)}>
              {s.link_label}
            </a>
          ) : null}
        </div>
      ) : null}

      {tiles ? (
        <div className="ml-wrap">
          <div className={`ml-cb__tiles ml-cb__tiles--n${blocks.length}`}>
            {blocks.map(({ id, b, url, title, image }) => (
              <a key={id} className="ml-cb__tile" href={url} style={{ '--ml-cb-x': `${b.focus}%` } as CSSProperties}>
                {image ? <ShopImg src={image} max={1800} sizes="(min-width: 990px) 50vw, 100vw" alt={title} /> : <Placeholder />}
                <span className="ml-cb__tcopy">
                  <span className="ml-cb__ttitle">{title}</span>
                  {b.text ? <span className="ml-cb__ttext">{b.text}</span> : null}
                  <span className="ml-cb__tcta">{b.cta || 'Shop now'}</span>
                </span>
              </a>
            ))}
          </div>
        </div>
      ) : (
        <div className="ml-cb__list">
          {blocks.map(({ id, b, c, url, title, image }) => {
            const pcHandle: string | undefined =
              b.products_collection && getCollection(b.products_collection) ? b.products_collection : c?.handle;
            const products =
              b.show_products && pcHandle && getCollection(pcHandle)
                ? liquidCollectionProducts(pcHandle).filter(isAvailable).slice(0, b.count || 4)
                : null;
            return (
              <div key={id} className="ml-cb__item">
                <a className="ml-cb__banner" href={url} style={{ '--ml-cb-x': `${b.focus}%` } as CSSProperties}>
                  {image ? (
                    <ShopImg src={image} max={3200} sizes="(min-width: 1200px) 1200px, 100vw" alt={title} className="ml-cb__img" />
                  ) : (
                    <Placeholder />
                  )}
                  <span className="ml-cb__copy">
                    <span className="ml-cb__title">{title}</span>
                    {b.text ? <span className="ml-cb__text">{b.text}</span> : null}
                    {b.note ? <span className="ml-cb__note">{b.note}</span> : null}
                    <span className="ml-cb__cta">{b.cta || 'Shop now'}</span>
                  </span>
                </a>

                {products ? (
                  <div className="ml-wrap">
                    <ul className="ml-cb__grid" role="list">
                      {products.map((p) => {
                        const img = featuredImage(p);
                        const price = productPrice(p);
                        const compare = productCompareAt(p);
                        const sale = compare > price;
                        return (
                          <li key={p.handle}>
                            <a className="ml-cb__card" href={`/products/${p.handle}`}>
                              <span className="ml-cb__media">
                                {img ? (
                                  <ProductImg image={img} max={800} widths={[300, 500, 800]} sizes="(min-width: 990px) 25vw, 50vw" alt={img.alt || p.title} />
                                ) : null}
                                {sale ? <span className="ml-cb__badge">Sale</span> : null}
                              </span>
                              <span className="ml-cb__name">{p.title}</span>
                              <span className="ml-cb__price">
                                <span className={sale ? 'ml-cb__now' : undefined}>
                                  {priceVaries(p) ? 'From ' : ''}
                                  {priceText(price)}
                                </span>
                                {sale ? <s>{money(compare)}</s> : null}
                              </span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="ml-cb__more">
                      <a className="ml-cb__btn" href={url}>
                        {b.view_all || 'View all'} {title}
                      </a>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
