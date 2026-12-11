import { cx } from '@/lib/format';
import type { SectionProps } from './registry';
import { BRANDS } from '@/lib/brand-logos';

// Port of sections/ml-brands.liquid: two rows of brand logos scrolling in opposite directions (CSS marquee,
// paused on hover; the CSS is global). Each row is printed twice so the loop is seamless.
//
// The logos are Shopify Files (brand-<name>.png), copied into public/shop-images. `width` is the logo's width at its display height (Liquid: img.aspect_ratio * height, rounded),
// taken from the live store because the aspect ratios are not in the local data.

const CDN = '/shop-images/';

// Logos that link to the brand's products. The vendor name must match the catalogue exactly
// (the filter is case-sensitive); brands with no products in the shop stay unlinked.
const VENDORS: Record<string, string> = {
  '5-11': '5.11 Tactical',
  bisley: 'Bisley',
  'biz-care': 'Biz Care',
  'biz-collection': 'Biz Collection',
  'biz-corporates': 'Biz Corporate',
  bolle: 'Bolle Safety',
  'hard-yakka': 'Hard Yakka',
  'king-gee': 'KingGee',
  magnum: 'Magnum',
  maxisafe: 'Maxisafe',
  mediq: 'MediQ',
  portwest: 'Portwest',
  'pro-choice': 'ProChoice',
  ritemate: 'Ritemate',
  'steel-blue': 'Steel Blue',
  syzmik: 'Syzmik',
};

function Logos({ list }: { list: typeof BRANDS }) {
  return (
    <>
      {list.map(([file, name, height, width]) => {
        const img = (
          <img
            src={`${CDN}brand-${file}.png`}
            alt={name}
            width={width}
            height={height}
            style={{ height: `${height}px`, width: 'auto' }}
            loading="lazy"
            decoding="async"
          />
        );
        const vendor = VENDORS[file];
        return (
          <li key={file} className="ml-brands__logo">
            {vendor ? (
              <a href={`/collections/all?${new URLSearchParams({ 'filter.p.vendor': vendor })}`} aria-label={`Shop ${name}`}>
                {img}
              </a>
            ) : (
              img
            )}
          </li>
        );
      })}
    </>
  );
}

export default function MlBrands({ section }: SectionProps) {
  const s = section.settings ?? {};
  const half = Math.floor(BRANDS.length / 2);
  const rowA = BRANDS.slice(0, half);
  const rowB = BRANDS.slice(half);

  return (
    <div className={cx('ml-brands ml-sec', s.compact && 'ml-brands--compact')}>
      <div className="ml-wrap">
        {s.heading ? <h2 className="ml-title ml-brands__heading">{s.heading}</h2> : null}
        {s.text ? <p className="ml-brands__lead">{s.text}</p> : null}
      </div>
      <div className="ml-brands__rows" aria-label="Brands we supply">
        <div className="ml-brands__row">
          <ul className="ml-brands__track">
            <Logos list={rowA} />
          </ul>
          <ul className="ml-brands__track" aria-hidden="true">
            <Logos list={rowA} />
          </ul>
        </div>
        <div className="ml-brands__row ml-brands__row--rev">
          <ul className="ml-brands__track">
            <Logos list={rowB} />
          </ul>
          <ul className="ml-brands__track" aria-hidden="true">
            <Logos list={rowB} />
          </ul>
        </div>
      </div>
    </div>
  );
}
