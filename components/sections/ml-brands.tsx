import { cx } from '@/lib/format';
import type { SectionProps } from './registry';

// Port of sections/ml-brands.liquid: two rows of brand logos scrolling in opposite directions (CSS marquee,
// paused on hover; the CSS is global). Each row is printed twice so the loop is seamless.
//
// The logos are Shopify Files (brand-<name>.png), copied into public/shop-images. `width` is the logo's width at its display height (Liquid: img.aspect_ratio * height, rounded),
// taken from the live store because the aspect ratios are not in the local data.

const CDN = '/shop-images/';

// name-of-file | Brand name | logo height in px (sized so every logo looks equally big) | width at that height
const BRANDS: [string, string, number, number][] = [
  ['4sys-forces', '4SYS Forces Footwear', 48, 89],
  ['5-11', '5.11 Tactical', 35, 120],
  ['ambi-dex', 'Ambi-dex', 37, 115],
  ['anthem', 'Anthem Workwear', 48, 86],
  ['atg', 'ATG', 55, 75],
  ['bates', 'Bates', 34, 124],
  ['bisley', 'Bisley Workwear', 40, 105],
  ['bison', 'Bison Workwear', 58, 53],
  ['biz-care', 'Biz Care', 35, 123],
  ['biz-collection', 'Biz Collection', 40, 105],
  ['biz-corporates', 'Biz Corporates', 27, 152],
  ['bizweld', 'Bizweld', 44, 97],
  ['black-knight', 'Black Knight', 40, 104],
  ['blundstone', 'Blundstone', 43, 97],
  ['bolle', 'Bolle Safety', 35, 118],
  ['boss', 'Boss', 49, 87],
  ['bouton', 'Bouton Optical', 43, 99],
  ['bt', 'BT', 58, 58],
  ['caiman', 'Caiman', 50, 85],
  ['dynamic', 'Dynamic Safety', 23, 151],
  ['eflare', 'eFlare', 40, 105],
  ['fibre-metal', 'Fibre-Metal', 32, 135],
  ['final-fit', 'Final Fit Safety', 58, 62],
  ['fuze', 'Fuze by KingGee', 44, 95],
  ['fxd', 'FXD', 43, 97],
  ['g-tek', 'G-Tek', 49, 87],
  ['gforce', 'G-Force', 33, 130],
  ['grippaz', 'Grippaz', 34, 123],
  ['hard-yakka', 'Hard Yakka', 35, 117],
  ['hi-tec', 'Hi-Tec', 44, 94],
  ['howard-leight', 'Howard Leight', 35, 123],
  ['king-gee', 'KingGee', 41, 104],
  ['magnum', 'Magnum', 46, 90],
  ['maxisafe', 'Maxisafe', 28, 152],
  ['mediq', 'MediQ', 36, 116],
  ['north', 'North', 50, 85],
  ['novax', 'Novax', 42, 99],
  ['oliver', 'Oliver', 53, 80],
  ['portwest', 'Portwest', 33, 131],
  ['pratt', 'Pratt Safety Systems', 38, 108],
  ['pro-choice', 'Pro Choice Safety Gear', 46, 90],
  ['puma-safety', 'Puma Safety', 52, 79],
  ['qrp', 'QRP', 33, 127],
  ['rainbird', 'Rainbird', 50, 84],
  ['reflective-apparel', 'Reflective Apparel', 36, 114],
  ['ritemate', 'Ritemate Workwear', 58, 58],
  ['scope', 'Scope', 30, 143],
  ['steel-blue', 'Steel Blue', 58, 47],
  ['syzmik', 'Syzmik', 37, 115],
  ['thorzt', 'Thorzt', 27, 152],
  ['totectors', 'Totectors', 58, 47],
  ['uniform-technology', 'Uniform Technology', 31, 136],
  ['uvex', 'Uvex', 39, 109],
  ['westchester', 'West Chester', 35, 117],
  ['wolverine', 'Wolverine', 23, 149],
  ['yes-chef', 'Yes!Chef', 34, 124],
];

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
