import { catalogue } from '@/components/layout/catalogue';
import { cx, imageUrl } from '@/lib/format';
import type { SectionProps } from './registry';
import { featuredImage } from './ml-home-shared';
import { pickProduct } from './home-picks';
import { Scroller } from './ml-scroller.client';

// Myer-style "Shop by category": a sideways row of square photo tiles, one per catalogue group
// (Shirts, Pants and shorts, Head, Hand, ...), each showing a product from the group's first sub-link
// (e.g. Corporate -> Shirts and blouses), which is more typical than the group collection's first item.
// Settings: heading, tint, rows (1 or 2: two rows scroll sideways together, like Myer).
export default function MlCategoryCarousel({ section }: SectionProps) {
  const s = section.settings ?? {};
  const used = new Set<string>();
  const tiles = catalogue()
    .tops.flatMap((t) => t.groups)
    .map((g) => {
      const p = pickProduct(g.links[0]?.link ?? g.link, used) ?? pickProduct(g.link, used);
      const img = p && featuredImage(p);
      return img ? { title: g.title, href: g.link, img: imageUrl(img.src, 400) } : null;
    })
    .filter((t): t is NonNullable<typeof t> => !!t);
  if (!tiles.length) return null;
  const heading = s.heading || 'Shop by category';

  return (
    <div className={cx('ml-sec ml-catrow', s.tint && 'ml-tint')}>
      <div className="ml-wrap">
        <h2 className="ml-title ml-catrow__heading ml-myer-heading">{heading}</h2>
        <Scroller label={heading} className={s.rows === 2 ? 'ml-catrow--2rows' : undefined}>
          {tiles.map((t) => (
            <li key={t.href + t.title} className="ml-catrow__item">
              <a className="ml-catrow__tile" href={t.href}>
                <span className="ml-catrow__img">
                  <img src={t.img} alt="" loading="lazy" width={400} height={400} />
                </span>
                <span className="ml-catrow__label">{t.title}</span>
              </a>
            </li>
          ))}
        </Scroller>
      </div>
    </div>
  );
}
