import { catalogue } from '@/components/layout/catalogue';
import { blocksOf } from '@/lib/theme';
import { cx, imageUrl, money, resolveLink, settingImage, priceText } from '@/lib/format';
import type { Block } from '@/lib/types';
import type { SectionProps } from './registry';
import { calmTitle, featuredImage, productCompareAt, productPrice } from './ml-home-shared';
import { discountPct, pickProduct, rowProducts } from './home-picks';

// Amazon-style card grid: white cards, each with a title, four photos with labels and a "See more" link.
// With `overlap` on, the grid rides up over the bottom of the hero above it.
// Blocks:
//   category { category, title, link_label }   one catalogue category; photos of its first four groups
//                                               (each photo comes from the group's first sub-link)
//   products { title, collection, sort, link_label }   four products from a collection, with prices
//   photos   { title, link, link_label, label_1..4, image_1..4, link_1..4 }   hand-picked photos

type Tile = { label: string; href: string; img: string; sub?: string; was?: string; badge?: string };
type Card = { id: string; title: string; href: string; more: string; tiles: Tile[]; prices?: boolean; photos?: boolean };

function categoryCard(b: Block & { id: string }): Card | null {
  const s = b.settings ?? {};
  const top = catalogue().tops.find((t) => t.title.toLowerCase() === String(s.category ?? '').toLowerCase());
  if (!top) return null;
  const used = new Set<string>();
  const tiles: Tile[] = [];
  for (const g of top.groups) {
    if (tiles.length === 4) break;
    const p = pickProduct(g.links[0]?.link ?? g.link, used) ?? pickProduct(g.link, used);
    const img = p && featuredImage(p);
    if (img) tiles.push({ label: g.title, href: g.link, img: imageUrl(img.src, 400) });
  }
  return { id: b.id, title: s.title || top.title, href: top.link, more: s.link_label || 'See more', tiles };
}

function productsCard(b: Block & { id: string }): Card | null {
  const s = b.settings ?? {};
  if (!s.collection) return null;
  const tiles = rowProducts(s.collection, 4, s.sort === 'discount' ? 'discount' : 'manual').map((p) => {
    const pct = discountPct(p);
    const compare = productCompareAt(p);
    return {
      label: calmTitle(p.title),
      href: `/products/${p.handle}`,
      img: imageUrl(featuredImage(p)!.src, 400),
      sub: priceText(productPrice(p)),
      was: pct ? money(compare) : undefined,
      badge: pct ? `-${pct}%` : undefined,
    };
  });
  return { id: b.id, title: s.title || 'Shop now', href: `/collections/${s.collection}`, more: s.link_label || 'See more', tiles, prices: true };
}

function photosCard(b: Block & { id: string }): Card | null {
  const s = b.settings ?? {};
  const tiles: Tile[] = [];
  for (let i = 1; i <= 4; i++) {
    const img = settingImage(s[`image_${i}`]);
    if (img && s[`label_${i}`]) tiles.push({ label: s[`label_${i}`], href: resolveLink(s[`link_${i}`]) || resolveLink(s.link), img });
  }
  return { id: b.id, title: s.title || '', href: resolveLink(s.link), more: s.link_label || 'See more', tiles, photos: true };
}

export default function MlCardGrid({ section }: SectionProps) {
  const s = section.settings ?? {};
  const cards = blocksOf(section)
    .map((b) => (b.type === 'category' ? categoryCard(b) : b.type === 'products' ? productsCard(b) : b.type === 'photos' ? photosCard(b) : null))
    .filter((c): c is Card => !!c && c.tiles.length > 0);
  if (!cards.length) return null;

  return (
    <div className={cx('ml-cards4', s.overlap && 'ml-cards4--overlap')}>
      <div className="ml-wrap">
        {s.heading ? <h2 className="ml-title ml-cards4__heading">{s.heading}</h2> : null}
        <ul className="ml-cards4__grid list-unstyled" role="list">
          {cards.map((c) => (
            <li key={c.id} className="ml-cards4__card">
              <h3 className="ml-cards4__title">
                <a href={c.href}>{c.title}</a>
              </h3>
              <ul className={cx('ml-cards4__quad list-unstyled', c.tiles.length < 3 && 'ml-cards4__quad--wide', c.photos && 'ml-cards4__quad--photos')} role="list">
                {c.tiles.map((t) => (
                  <li key={t.href + t.label}>
                    <a className="ml-cards4__tile" href={t.href}>
                      <span className="ml-cards4__img">
                        <img src={t.img} alt="" loading="lazy" width={400} height={400} />
                        {t.badge ? <span className="ml-cards4__badge">{t.badge}</span> : null}
                      </span>
                      <span className={cx('ml-cards4__label', c.prices && 'ml-cards4__label--clamp')}>{t.label}</span>
                      {t.sub ? (
                        <span className="ml-cards4__sub">
                          {t.sub}
                          {t.was ? <s>{t.was}</s> : null}
                        </span>
                      ) : null}
                    </a>
                  </li>
                ))}
              </ul>
              {c.href ? (
                <a className="ml-cards4__more" href={c.href}>
                  {c.more}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
