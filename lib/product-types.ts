// Shop-facing product types. The catalogue's own product_type came from Shopify as 160 values for
// 2,356 products (Tees / T-Shirts / Tees & T-Tops, Hoodie / Hoodies, keyword lists like
// "scrub pants;aged care;nursing;…", vague ones like Clothes or Personal Protection - PPE, and 73 blanks).
// The storefront shows one of the types below instead: the old type when it is specific, the title when
// the old type is vague or blank or names something less specific. The database is not changed.
// Plain data and functions, safe to import from server and client components.

export const PRODUCT_TYPES = [
  'T-shirts', 'Polos', 'Shirts', 'Blouses', 'Singlets', 'Jumpers and cardigans', 'Hoodies and fleece',
  'Jackets', 'Rainwear', 'Vests',
  'Pants', 'Jeans', 'Shorts', 'Skirts',
  'Dresses', 'Coveralls and overalls',
  'Scrubs', 'Lab coats', 'Chef wear', 'Aprons',
  'Sportswear',
  'Boots', 'Shoes',
  'Hard hats', 'Safety glasses and goggles', 'Face shields', 'Hearing protection', 'Respirators and masks', 'Gloves', 'Fall protection', 'Knee pads',
  'Hats and caps', 'Socks', 'Belts', 'Bags', 'Ties and scarves', 'Tactical gear',
  'First aid', 'Fire and spill', 'Safety lighting and signs', 'Print and sewing supplies',
  'Other',
] as const;
export type ProductType = (typeof PRODUCT_TYPES)[number];

// Checked in order; the first match wins. Specific items come before the general words they contain
// (a welding helmet before a hard hat, an apron before chef wear, a polo before a shirt, a shirt
// before "short", since "short sleeve" is not shorts), and words that also turn up in clothing titles
// (zip, tape, pack, tie, strap) come after the clothing rules ("Quarter Zip Pullover", "3 Pack Tee").
const RULES: [RegExp, ProductType][] = [
  [/underscrub/, 'T-shirts'],
  [/scrub/, 'Scrubs'],
  [/lab coat|dust coat|\blab\b/, 'Lab coats'],
  [/apron/, 'Aprons'],
  [/\bchef(?!s? works)|necker|\bchics\b/, 'Chef wear'],
  [/coverall|overall|bib (and|&) brace|boiler ?suit|\bzippies\b/, 'Coveralls and overalls'],
  [/welding (helmet|mask|eye)|face ?shield/, 'Face shields'],
  [/ear ?muff|ear ?plug|hearing|ear protection|ear defender/, 'Hearing protection'],
  [/hard ?hat|bump cap|safety helmet|chin ?strap|\bhelmet|v-gard/, 'Hard hats'],
  [/glasses|goggle|spectacle|eyewear|eye protection|\bspecs?\b|anti ?fog/, 'Safety glasses and goggles'],
  [/respirat|\bmasks?\b|\bfilters?\b|cartridge/, 'Respirators and masks'],
  [/glove|hand protection/, 'Gloves'],
  [/harness|lanyard|fall arrest|fall protection|anchor|lifeline|rope grab|self.?retract|shock absorber|quickdraw|climbing/, 'Fall protection'],
  [/knee ?pad/, 'Knee pads'],
  [/nursing kit|first aid|defibrillator|\baed\b|eye ?wash|bandage|burns?\b/, 'First aid'],
  [/fire (extinguisher|blanket)|welding blanket|spill|absorbent/, 'Fire and spill'],
  [/holster|plate carrier|hardpoint|\bpouch|\bmolle\b|\bsling\b|\bepaulettes\b/, 'Tactical gear'],
  [/\bboots?\b|gumboot/, 'Boots'],
  [/shoe|sneaker|runner|\bclogs?\b|footwear/, 'Shoes'],
  [/\brain|wet weather|poncho/, 'Rainwear'],
  [/shirt dress|\bdress$|\bdress -|\bdresses\b/, 'Dresses'],
  [/polo/, 'Polos'],
  [/\btees?\b|t-?shirt|t-?tops?/, 'T-shirts'],
  [/singlet|\btank\b/, 'Singlets'],
  [/blouse/, 'Blouses'],
  [/shirt/, 'Shirts'],
  [/\bhood(ie|y)s?\b|fleece|sweatshirt|sweat ?top/, 'Hoodies and fleece'],
  [/jumper|cardigan|sweater|knit|pullover|jersey/, 'Jumpers and cardigans'],
  [/\bvests?\b|gilet|jerkin|waistcoat|life ?jacket|bodywarmer/, 'Vests'],
  [/jacket|\bcoats?\b|overcoat|blazer|parka|softshell|bomber|smock|outerwear|\bsuit\b|suitin/, 'Jackets'],
  [/\bjeans?\b|denim/, 'Jeans'],
  [/\bshorts\b|\bshort\b(?! sleeve)|skort/, 'Shorts'],
  [/skirt/, 'Skirts'],
  [/\bpants?\b|trouser|legging|chino|cargo|slack|bottoms|underpant/, 'Pants'],
  [/\bsocks?\b/, 'Socks'],
  [/\bbelts?\b/, 'Belts'],
  [/\bbags?\b|backpack|wallet/, 'Bags'],
  [/\bties?\b|necktie|scarf/, 'Ties and scarves'],
  [/sticker|\bdtf\b|heat transfer|\bbuttons?\b|zip puller|zipper|thread|\bpatch|cutaway|label/, 'Print and sewing supplies'],
  [/warning light|beacon|torch|flashlight|lighting|\blamp|\bsigns?\b|barrier|\bcones?\b/, 'Safety lighting and signs'],
  [/\bhats?\b|\bcaps?\b|beanie|boonie|headwear|bucket|visor/, 'Hats and caps'],
  [/\bstraps?\b/, 'Tactical gear'],
  [/(short|long) sleeve$|political uniform|seragam|\btops?\b/, 'Shirts'],
  [/sport|rugby|workout|training|teamwear|active/, 'Sportswear'],
];

const find = (s: string): ProductType | undefined => {
  const t = s.toLowerCase();
  for (const [re, type] of RULES) if (re.test(t)) return type;
  return undefined;
};

// Old types that say nothing about what the item is: the title decides for these.
const VAGUE = new Set([
  '', 'clothes', 'uniforms', 'personal protection - ppe', 'safety equipments', 'equipments', 'accessories', 'hospitality',
  'food industry', 'business corporate', 'smart casual', 'mens', 'workwear', 'responder', 'shirts & blouses', 'outerwear',
  'sportwear', 'workout', 'clearance',
]);
// Types specific enough that a title naming one wins over the old type ("Women's Mojave Chef Jacket"
// filed under Jackets is chef wear; "Work Boots 5"" filed under Shoes is boots).
const SPECIFIC = new Set<ProductType>([
  'Scrubs', 'Lab coats', 'Aprons', 'Chef wear', 'Coveralls and overalls', 'Rainwear', 'Boots', 'Polos', 'T-shirts', 'Shirts',
  'Jeans', 'Vests', 'Dresses', 'Hard hats', 'Safety glasses and goggles', 'Hearing protection', 'Respirators and masks', 'Gloves',
]);

/** The shop-facing type for a product: from its old product_type when that is specific, else from its title, else Other. */
export function productType(title: string, raw: string): ProductType {
  const r = raw.trim().toLowerCase();
  const fromTitle = find(title);
  if (VAGUE.has(r) || r.includes(';')) return fromTitle ?? find(r.replace(/;/g, ' ')) ?? 'Other';
  const fromType = find(r);
  if (!fromType) return fromTitle ?? 'Other';
  return fromTitle && fromTitle !== fromType && SPECIFIC.has(fromTitle) ? fromTitle : fromType;
}

/** A product-type filter value from a link: a current type as is, an old one (e.g. "Tees") mapped. */
export function productTypeParam(v: string): string {
  return (PRODUCT_TYPES as readonly string[]).includes(v) ? v : (find(v.replace(/;/g, ' ')) ?? v);
}
