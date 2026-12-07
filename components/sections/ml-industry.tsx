import { collectionProducts, getCollection } from '@/lib/catalog';
import { money, stripHtml, truncateWords, priceText } from '@/lib/format';
import type { Product } from '@/lib/types';
import { featuredImage, imageTagProps, shopImage, type Img } from './content-helpers';
import type { SectionProps } from './registry';

// Port of sections/ml-industry.liquid (template collection.industry): full-width hero with the heading
// and one line overlaid, then the suggested kit grouped by category (in-stock products per group).
// Industry data and kits are snippets/ml-industries.liquid, matched on the collection's handle.

// I | key | title | collection handle | image file | one-line intro | link (optional)
// K | key | kit group title | collection handle the products come from
const INDUSTRIES = `
I|construction|Construction|kinggee-100|ml-banner-hi-vis-v8.jpg|Hi-vis, boots, hard hats and work shirts for site crews.
I|oil-gas|Oil and gas|coveralls|ml-banner-hi-vis-v4.jpg|Flame-resistant coveralls and certified PPE for rigs and plants.|/pages/oil-gas
I|hospitality|Hospitality|hospitality|ml-banner-hospitality-v8.jpg|Chef whites, aprons and front-of-house uniforms.
I|healthcare|Healthcare|medical-uniforms|ml-banner-medical-v8.jpg|Scrubs and clinic uniforms in sizes for the whole team.
I|schools|Schools|school-uniforms|ml-banner-activewear-v8.jpg|Shirts, skirts, pants and sportswear for students.
I|security|Security|tactical-gear|ml-banner-tactical-v7.jpg|Duty shirts, pants and jackets for guards and patrol teams.
I|government|Government and NGOs|business-corporate|ml-hero-team-quote.jpg|Branded uniforms and field kits for offices and programmes.
K|construction|Workwear|kinggee-100
K|construction|Hi-vis|hi-vis
K|construction|Head protection|safety-helmet
K|construction|Safety boots|work-boots
K|oil-gas|Coveralls|fire-coveralls
K|oil-gas|Hand protection|safety-gloves
K|oil-gas|Eye protection|safety-glasses
K|oil-gas|Safety boots|work-boots
K|hospitality|Chef wear|chefs-uniform
K|hospitality|Aprons|apron
K|hospitality|Chef's hats|chef-hats
K|healthcare|Scrubs|medical-uniforms
K|healthcare|First aid|mediq
K|schools|School uniforms|school-uniforms
K|schools|Polos and tees|polos-tees
K|schools|Sportswear|sportwear
K|security|Shirts|mens-tactical-shirts
K|security|Pants|tactical-pants
K|security|Jackets|outerwear
K|security|Bags|tactical-bags
K|government|Corporate shirts|blouse
K|government|Trousers|corporate-pants
K|government|Polos|polos-tees
K|government|Hi-vis vests|hi-vist-vest
`
  .trim()
  .split('\n')
  .map((l) => l.trim().split('|'));

const CSS = `
  .ml-ind__hero { position: relative; height: clamp(300px, 42vw, 520px); overflow: hidden; background: #222; }
  .ml-ind__hero > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .ml-ind__overlay { position: absolute; inset: 0; display: flex; align-items: flex-end; padding-bottom: 40px; background: linear-gradient(to top, rgb(0 0 0 / 0.55), rgb(0 0 0 / 0) 60%); color: #fff; }
  .ml-ind__overlay .ml-wrap { width: 100%; }
  .ml-ind__title { margin: 0; font-size: clamp(2rem, 4.5vw, 3.25rem); font-weight: 700; line-height: 1.05; color: #fff; }
  .ml-ind__intro { max-width: 560px; margin: 10px 0 0; font-size: 1.0625rem; color: #fff; }
  .ml-ind > .ml-sec { padding-top: var(--ml-space, 72px) !important; }
  .ml-ind__kit-heading { margin: 0 0 var(--ml-head-gap, 28px); }
  .ml-ind__none { color: #555; }
  .ml-ind__groups { display: flex; flex-direction: column; gap: 48px; }
  .ml-ind__ghead { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
  .ml-ind__gtitle { margin: 0; font-size: 1.125rem; font-weight: 700; }
  .ml-ind__gall { color: #111; font-size: 0.875rem; font-weight: 500; text-decoration: none; }
  .ml-ind__gall::after { content: ' \\203A'; }
  .ml-ind__gall:hover { text-decoration: underline; text-underline-offset: 3px; }
  @media (max-width: 749px) {
    .ml-ind__overlay { padding-bottom: 24px; }
    .ml-ind__groups { gap: 36px; }
  }
`;

const prices = (p: Product) => {
  const v = p.variants.map((x) => parseFloat(x.price)).filter((n) => n > 0); // $0 = price not set
  if (!v.length) return { price: 0, varies: false, compare: 0 };
  const min = Math.min(...v);
  const cmp = p.variants.map((x) => parseFloat(x.compare_at_price ?? '0')).filter((n) => n > 0);
  return { price: min, varies: Math.max(...v) !== min, compare: cmp.length ? Math.max(...cmp) : 0 };
};

export default function MlIndustry({ section, context }: SectionProps) {
  const collection = context.collection;
  const s = section.settings ?? {};
  const row = INDUSTRIES.find((f) => f[0] === 'I' && f[3] === collection?.handle);
  const key = row?.[1] ?? '';
  const title = row ? row[2] : collection?.title ?? '';
  const intro = row ? row[5] : truncateWords(stripHtml(collection?.description ?? ''), 22);
  let hero: Img | null = row ? shopImage(`shopify://shop_images/${row[4]}`) : null;
  if (!hero && collection?.image) {
    const i = collection.image;
    hero = { src: i.src, width: i.width, height: i.height, alt: i.alt ?? '', aspect: i.width / i.height };
  }
  const per = Number(s.count) || 4;

  return (
    <div className="ml-ind">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="ml-ind__hero">
        {hero && <img {...imageTagProps(hero, 2400, [750, 1200, 1800, 2400])} sizes="100vw" alt="" fetchPriority="high" />}
        <div className="ml-ind__overlay">
          <div className="ml-wrap">
            <h1 className="ml-ind__title">{title}</h1>
            {intro ? <p className="ml-ind__intro">{intro}</p> : null}
          </div>
        </div>
      </div>

      {s.show_kit !== false && <div className="ml-sec">
        <div className="ml-wrap">
          <h2 className="ml-title ml-ind__kit-heading">{s.kit_heading}</h2>
          {!key && (
            <p className="ml-ind__none">
              No suggested kit set up for this collection yet. Add K lines for it in snippets/ml-industries.liquid.
            </p>
          )}
          <div className="ml-ind__groups">
            {INDUSTRIES.filter((f) => f[0] === 'K' && f[1] === key).map((f) => {
              const gc = getCollection(f[3]);
              if (!gc) return null;
              const products = collectionProducts(gc.handle)
                .filter((p) => p.variants.some((v) => v.available))
                .slice(0, per);
              return (
                <section className="ml-ind__group" aria-label={f[2]} key={f[2] + f[3]}>
                  <div className="ml-ind__ghead">
                    <h3 className="ml-ind__gtitle">{f[2]}</h3>
                    <a className="ml-ind__gall" href={`/collections/${gc.handle}`}>
                      View all
                    </a>
                  </div>
                  <ul className="ml-cb__grid" role="list">
                    {products.map((p) => {
                      const img = featuredImage(p);
                      const { price, varies, compare } = prices(p);
                      const sale = compare > price;
                      return (
                        <li key={p.handle}>
                          <a className="ml-cb__card" href={`/products/${p.handle}`}>
                            <span className="ml-cb__media">
                              {img && (
                                <img
                                  {...imageTagProps(img, 800, [300, 500, 800])}
                                  sizes="(min-width: 990px) 25vw, 50vw"
                                  alt={img.alt || p.title}
                                  loading="lazy"
                                />
                              )}
                              {sale && <span className="ml-cb__badge">Sale</span>}
                            </span>
                            <span className="ml-cb__name">{p.title}</span>
                            <span className="ml-cb__price">
                              <span className={sale ? 'ml-cb__now' : undefined}>
                                {varies ? 'From ' : ''}
                                {priceText(price)}
                              </span>
                              {sale && <s>{money(compare)}</s>}
                            </span>
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      </div>}
    </div>
  );
}
