import type { CSSProperties } from 'react';
import { collectionProducts, getCollection, getProduct } from '@/lib/catalog';
import { cx, resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import { featuredImage, imageTagProps, shopImage, themeAsset, type Img } from './content-helpers';
import type { SectionProps } from './registry';

// Port of sections/ml-categories.liquid ("Categories"): cards with a product photo, or 5.11-style banners.

function Chev() {
  return (
    <svg className="ml-chev" width="7" height="12" viewBox="0 0 7 12" fill="none" aria-hidden="true">
      <path d="M1 1l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// One hand-picked product (white background photo) per category. fit = where the product sits inside its
// photo (centre x/y, width/height as fractions, photo height/width), so every product is zoomed to the same size.
const PICKS: Record<string, [string, string]> = {
  'kinggee-100': ['bizflame-work-stretch-panelled-coverall', '--cx:.496;--cy:.499;--bw:.418;--bh:.968;--ar:1'],
  'hi-vis': ['hi-vis-d-n-zip-safety-vest', '--cx:.5075;--cy:.4825;--bw:.5;--bh:.805;--ar:1'],
  'safety-boots': ['foundations-gravel-suede-lace-boot', '--cx:.499;--cy:.5;--bw:.938;--bh:.517;--ar:1.5'],
  'tactical-gear': ['tactical-pant', '--cx:.5075;--cy:.48;--bw:.56;--bh:.94;--ar:1'],
  'business-corporate': ['f-l', '--cx:.495;--cy:.498;--bw:.87;--bh:.967;--ar:1.22'],
  hospitality: ['h-b', '--cx:.4975;--cy:.495;--bw:.94;--bh:.953;--ar:1.22'],
  'medical-uniforms': ['f-u', '--cx:.505;--cy:.508;--bw:.93;--bh:.91;--ar:1.2225'],
  sportwear: ['copy-of-kids-flash-tee', '--cx:.504;--cy:.492;--bw:.8175;--bh:.5;--ar:1.415'],
};

const fitStyle = (fit: string) =>
  Object.fromEntries(fit.split(';').map((d) => d.split(':') as [string, string])) as CSSProperties;

export default function MlCategories({ section }: SectionProps) {
  const s = section.settings ?? {};
  const layout = s.layout || 'cards';

  return (
    <div className={`ml-cats ml-sec ml-cats--${layout}`} style={{ '--ml-accent': '#111', '--ml-cols': s.columns } as CSSProperties}>
      <div className="ml-wrap">
        <div className="ml-cats__head">
          <div>
            {s.eyebrow ? <p className="ml-eyebrow">{s.eyebrow}</p> : null}
            {s.heading ? <h2 className="ml-title">{s.heading}</h2> : null}
          </div>
          {s.link_label ? (
            <a className="ml-cats__all" href={resolveLink(s.link) || '/collections/all'}>
              {s.link_label} <Chev />
            </a>
          ) : null}
        </div>
        <div className="ml-cats__grid">
          {blocksOf(section).map((block) => {
            const b = block.settings ?? {};
            const col = b.collection ? getCollection(b.collection) : undefined;
            let img: Img | null = null;
            let isProduct = false;
            let fit = '';

            // 1. A product picked in the theme editor wins
            const featured = featuredImage(b.product ? getProduct(b.product) : undefined);
            if (featured) {
              img = featured;
              isProduct = true;
            }
            // 2. Otherwise the hand-picked product for the category
            if (!img && col && PICKS[col.handle]) {
              const [pick, f] = PICKS[col.handle];
              const picked = featuredImage(getProduct(pick));
              if (picked) {
                img = picked;
                isProduct = true;
                fit = f;
              }
            }
            // 3. Fallbacks: block image, collection image, first product
            if (!img) img = shopImage(b.image);
            if (!img && col) {
              if (col.image) img = { ...col.image, alt: col.image.alt ?? '', aspect: col.image.width / col.image.height };
              else {
                img = featuredImage(collectionProducts(col.handle, 1)[0]);
                isProduct = true;
              }
            }

            const title = b.title || col?.title || '';
            const url = col ? `/collections/${col.handle}` : '/collections/all';

            if (layout === 'banners' && b.asset) {
              // Banner: the category's own photo with its products, black bar with the name (5.11 style)
              const base = String(b.asset).trim();
              const srcS = themeAsset(`${base}-1200.jpg`);
              const srcL = themeAsset(`${base}-2400.jpg`);
              return (
                <a className="ml-catb" href={url} key={block.id}>
                  <span className="ml-catb__media">
                    <img
                      src={srcS}
                      srcSet={`${srcS} 800w, ${srcL} 1792w`}
                      sizes="(min-width: 990px) 25vw, 50vw"
                      alt={title}
                      width={1200}
                      height={1500}
                      loading="lazy"
                      style={{ objectPosition: `${b.focus ?? 50}% 50%` }}
                    />
                  </span>
                  <span className="ml-catb__bar">
                    <span className="ml-catb__title">{title}</span>
                    <svg className="ml-catb__chev" width="10" height="16" viewBox="0 0 10 16" fill="none" aria-hidden="true">
                      <path d="M2 2l6 6-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </a>
              );
            }

            return (
              <a className="ml-cat" href={url} key={block.id}>
                <div
                  className={cx('ml-cat__media', isProduct && 'ml-cat__media--product', fit && 'ml-cat__media--fit')}
                  style={fit ? fitStyle(fit) : undefined}
                >
                  {img ? (
                    <img
                      {...imageTagProps(img, 1000, [400, 600, 800, 1000])}
                      alt={title}
                      loading="lazy"
                      sizes="(min-width: 990px) 25vw, 50vw"
                    />
                  ) : (
                    <svg className="ml-placeholder" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 525.5 525.5" aria-hidden="true">
                      <rect width="525.5" height="525.5" fill="#f5f5f7" />
                    </svg>
                  )}
                </div>
                <div className="ml-cat__body">
                  <span className="ml-cat__title">{title}</span>
                  {b.subtitle ? <span className="ml-cat__sub">{b.subtitle}</span> : null}
                  <span className="ml-cat__cta">
                    View category <Chev />
                  </span>
                </div>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
