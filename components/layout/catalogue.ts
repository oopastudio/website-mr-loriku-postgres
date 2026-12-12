// The catalogue menu and industries list, in the format of the theme's snippets/ml-catalogue.liquid and
// ml-industries.liquid. Since 12 Dec 2026 the menu follows category tree version 2 (modules/catalogue/tree.ts)
// rather than the Shopify theme; the links still open the shop's collections and searches.
// Feeds the desktop mega menu, the mobile drill-down and the search panel's category list.
// Plain data, safe to import from server and client components.

export const CATALOGUE_TEXT = `
1|Clothing|CLO|/collections/kinggee-100|ml-banner-workwear-v7.jpg
2|Shirts and polos|SHP|/collections/workwear-shirt
2|T-shirts and singlets|TSH|/collections/mens-tees
2|Jackets and coats|JAC|/collections/mens-jacket
2|Vests|VES|/search?q=vest&type=product
2|Rainwear|RAI|/search?q=rain&type=product
2|Hoodies and knitwear|KNT|/collections/jacket-hoodies
2|Pants|PAN|/collections/workwear-pants-mens
2|Shorts|SHO|/collections/mens-short-pants
2|Coveralls and overalls|COV|/collections/coveralls
2|Dresses and skirts|DRE|/search?q=dress&type=product
2|Blazers and suits|BLA|/collections/mens-blazer
1|Uniforms|UNI|/collections/uniforms|ml-banner-corporate-v7.jpg
2|Chefwear|CHF|/collections/chefs-uniform
2|Aprons|APR|/collections/apron
2|Scrubs and healthcare|SCR|/collections/medical-uniforms
2|School|SCH|/collections/school-uniforms
2|Security and tactical|SEC|/collections/tactical-gear
2|Sport and teamwear|SPT|/collections/sportwear
1|Footwear|FTW|/collections/safety-boots|ml-cert-footwear-v2.jpg
2|Safety boots|SAB|/collections/work-boots
2|Safety shoes and trainers|SAS|/search?q=safety+shoe&type=product
2|Duty and tactical boots|DUT|/search?q=tactical+boot&type=product
2|Work and casual shoes|WOS|/search?q=shoe&type=product
2|Gumboots|GUM|/search?q=gumboot&type=product
1|PPE|PPE|/collections/safety-equipments|ml-cert-head-v2.jpg
2|Head protection|HED|/collections/safety-helmet
2|Eye and face protection|EYE|/collections/safety-glasses
2|Hearing protection|EAR|/collections/ear-muff
2|Respiratory protection|RSP|/collections/mask
2|Gloves|HND|/collections/safety-gloves
2|Height safety|FAL|/collections/safety-harness
2|Hi-vis|HVS|/collections/hi-vis
2|Protective clothing|BOD|/search?q=welding&type=product
2|Water safety|WAT|/search?q=life+vest&type=product
1|First aid|FAD|/collections/mediq|ml-banner-medical-v8.jpg
2|First aid kits and refills|KIT|/collections/mediq
2|Defibrillators and pads|AED|/search?q=heartsine&type=product
1|Workplace safety|SAF|/search?q=traffic&type=product|ml-cert-tape-v2.jpg
2|Signs and stickers|SGN|/search?q=sign&type=product
2|Traffic and barriers|TRF|/search?q=traffic&type=product
2|Safety tape|TAP|/search?q=tape&type=product
2|Fire and spill|FIR|/search?q=fire&type=product
1|Accessories|ACC|/collections/accessories|ml-banner-tactical-v8.jpg
2|Caps and hats|CAH|/collections/smart-casual-hats
2|Belts and duty gear|BEL|/collections/corporate-belts
2|Socks|SOC|/collections/socks
2|Ties and scarves|TIE|/search?q=tie&type=product
2|Badges and epaulettes|NAB|/search?q=epaulette&type=product
2|Bags|BAG|/collections/tactical-bags
2|Flags|FLG|/search?q=flag&type=product
1|Services|SRV|/pages/custom|ml-embroidery-machine.jpg
2|Embroidery|EMB|/pages/embroidery
2|UV DTF sticker printing|UDS|/pages/uv-dtf-stickers
M|New arrivals||/collections/newest-products
M|Bestsellers||/collections/best-selling-products
M|On sale||/collections/fast-sale
`;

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
`;

export type CatLink = { title: string; link: string };
export type CatGroup = CatLink & { code: string; links: CatLink[] };
export type CatTop = CatLink & { code: string; image: string; groups: CatGroup[] };
export type Industry = { key: string; title: string; handle: string; image: string; intro: string; url: string };
export type IndustryKit = { key: string; title: string; handle: string };

const rows = (text: string) =>
  text
    .trim()
    .split('\n')
    .map((l) => l.trim().split('|'));

/** Level-1 categories with their level-2 groups and level-3 links, plus the "M" merchandising links. */
export function catalogue(): { tops: CatTop[]; merch: CatLink[] } {
  const tops: CatTop[] = [];
  const merch: CatLink[] = [];
  for (const f of rows(CATALOGUE_TEXT)) {
    const [level, title, code = '', link = '', image = ''] = f;
    if (level === '1') tops.push({ title, code, link, image, groups: [] });
    else if (level === '2') tops.at(-1)?.groups.push({ title, code, link, links: [] });
    else if (level === '3') tops.at(-1)?.groups.at(-1)?.links.push({ title, link });
    else if (level === 'M') merch.push({ title, link });
  }
  return { tops, merch };
}

/** Industry rows ("I") with the link the theme computes, and the suggested kits ("K"). */
export function industries(): { industries: Industry[]; kits: IndustryKit[] } {
  const list: Industry[] = [];
  const kits: IndustryKit[] = [];
  for (const f of rows(INDUSTRIES)) {
    if (f[0] === 'I') {
      const [, key, title, handle, image, intro, link] = f;
      list.push({ key, title, handle, image, intro, url: link || `/industries/${key}` });
    } else if (f[0] === 'K') {
      kits.push({ key: f[1], title: f[2], handle: f[3] });
    }
  }
  return { industries: list, kits };
}

// `images[file]` in the theme are files in Shopify Content > Files, served from the store CDN.
// Height/width ratios as rendered by the live theme (the CDN resizes on ?width=).
const FILE_RATIOS: Record<string, number> = {
  'ml-banner-workwear-v7.jpg': 357 / 640,
  'ml-banner-corporate-v7.jpg': 357 / 640,
  'ml-cert-head-v2.jpg': 1,
  'ml-cert-tape-v2.jpg': 1,
  'ml-cert-footwear-v2.jpg': 1,
  'ml-banner-tactical-v8.jpg': 357 / 640,
  'ml-embroidery-machine.jpg': 458 / 640,
  'ml-banner-hi-vis-v8.jpg': 268 / 480,
  'ml-banner-hi-vis-v4.jpg': 268 / 480,
  'ml-banner-hospitality-v8.jpg': 268 / 480,
  'ml-banner-medical-v8.jpg': 268 / 480,
  'ml-banner-activewear-v8.jpg': 268 / 480,
  'ml-banner-tactical-v7.jpg': 268 / 480,
  'ml-hero-team-quote.jpg': 320 / 480,
};

/** {{ images[file] | image_url: width: w }} plus the height image_tag would print. */
export function shopFile(file: string, width: number): { src: string; width: number; height: number } | null {
  if (!file) return null;
  const ratio = FILE_RATIOS[file] ?? 0.5625;
  return { src: `/shop-images/${file}`, width, height: Math.round(width * ratio) };
}
