// Brand logos (Shopify Files brand-<name>.png, copied into public/shop-images), shared by the scrolling brand
// row on the home page and the logo above a product's title.

// name-of-file | Brand name | logo height in px (sized so every logo looks equally big) | width at that height
export const BRANDS: [string, string, number, number][] = [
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

// (Han, 11 Dec 2026: "the logo could be above title ... apply to all products") the catalogue's vendor names, spelled
// as they come from Shopify, matched to a logo file
const VENDOR_FILES: Record<string, string> = {
  '511': '5-11', '511tactical': '5-11', bisley: 'bisley', bisleyworkwear: 'bisley', bizcare: 'biz-care',
  bizcollection: 'biz-collection', bizcorporate: 'biz-corporates', bizcorporates: 'biz-corporates',
  bolle: 'bolle', bollesafety: 'bolle', hardyakka: 'hard-yakka', kinggee: 'king-gee', magnum: 'magnum',
  maxisafe: 'maxisafe', mediq: 'mediq', portwest: 'portwest', prochoice: 'pro-choice', prochoicesafetygear: 'pro-choice',
  ritemate: 'ritemate', ritemateworkwear: 'ritemate', steelblue: 'steel-blue', syzmik: 'syzmik', blundstone: 'blundstone',
  uvex: 'uvex', northsafety: 'north', howardleight: 'howard-leight', fxd: 'fxd', oliver: 'oliver', bates: 'bates',
  wolverine: 'wolverine', totectors: 'totectors', yeschef: 'yes-chef',
};
const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The logo for a product's brand, or null (then the brand name is shown as text). */
export function vendorLogo(vendor: string): { src: string; name: string; width: number; height: number } | null {
  const file = VENDOR_FILES[key(vendor)];
  const b = file && BRANDS.find(([f]) => f === file);
  return b ? { src: `/shop-images/brand-${b[0]}.png`, name: b[1], width: b[3], height: b[2] } : null;
}

/** The shop's own items have no brand to show. */
export const isOwnBrand = (vendor: string) => /^mr\.? ?loriku$/i.test(vendor.trim());
