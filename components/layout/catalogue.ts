// The theme-only catalogue tree (snippets/ml-catalogue.liquid) and industries list
// (snippets/ml-industries.liquid), copied verbatim and parsed the way the Liquid snippets split them.
// Feeds the desktop mega menu, the mobile drill-down and the search panel's category list.
// Plain data, safe to import from server and client components.

const CATALOGUE = `
1|Workwear|WRK|/collections/kinggee-100|ml-banner-workwear-v7.jpg
2|Shirts|SHT|/collections/workwear-shirt
3|Polo shirts||/collections/mens-workwear-polo
3|Work shirts||/collections/mens-workwear-shirt-long-sleves
3|T-shirts||/collections/mens-tees
2|Pants and shorts|PNT|/collections/workwear-pants-mens
3|Work pants||/collections/workwear-pants-mens
3|Cargo pants||/search?q=cargo+pants&type=product
3|Shorts||/collections/mens-short-pants
2|Coveralls and overalls|COV|/collections/coveralls
2|Jackets and vests|JKT|/collections/jacket-hoodies
3|Work jackets||/collections/mens-jacket
3|Vests||/search?q=vest&type=product
3|Rainwear||/search?q=rain&type=product
1|Uniforms|UNI|/collections/uniforms|ml-banner-corporate-v7.jpg
2|School|SCH|/collections/school-uniforms
3|Shirts and blouses||/search?q=school+shirt&type=product
3|Pants and skirts||/search?q=school+skirt&type=product
3|Dresses||/collections/dress
3|Sportswear||/collections/sportwear
2|Corporate|COR|/collections/business-corporate
3|Shirts and blouses||/collections/blouse
3|Trousers and skirts||/collections/corporate-pants
3|Blazers||/collections/mens-blazer
2|Hospitality and health|HOS|/collections/hospitality
3|Chef wear||/collections/chefs-uniform
3|Aprons||/collections/apron
3|Scrubs||/collections/medical-uniforms
2|Security|SEC|/collections/tactical-gear
3|Shirts||/collections/mens-tactical-shirts
3|Pants||/collections/tactical-pants
3|Jackets||/collections/outerwear
1|PPE|PPE|/collections/safety-equipments|ml-cert-head-v2.jpg
2|Head|HED|/collections/safety-helmet
3|Hard hats||/collections/safety-helmet
3|Bump caps||/search?q=bump+cap&type=product
3|Hard hat accessories||/search?q=chin+strap&type=product
2|Eye and face|EYE|/collections/safety-glasses
3|Safety glasses||/collections/safety-glasses
3|Goggles||/search?q=goggles&type=product
3|Face shields||/search?q=face+shield&type=product
3|Welding helmets||/search?q=welding+helmet&type=product
2|Hearing|EAR|/collections/ear-muff
3|Earplugs||/search?q=earplugs&type=product
3|Earmuffs||/collections/ear-muff
2|Respiratory|RSP|/collections/mask
3|Disposable masks||/search?q=disposable+mask&type=product
3|Reusable respirators||/collections/mask
3|Filters and cartridges||/search?q=filter&type=product
2|Hand|HND|/collections/safety-gloves
3|General purpose gloves||/collections/safety-gloves
3|Cut-resistant gloves||/search?q=cut+resistant+glove&type=product
3|Chemical gloves||/search?q=chemical+glove&type=product
3|Electrical gloves||/search?q=electrical+glove&type=product
3|Disposable gloves||/search?q=disposable+glove&type=product
2|Foot|FOT|/collections/safety-boots
3|Safety boots||/collections/work-boots
3|Safety shoes||/search?q=safety+shoe&type=product
3|Gumboots||/search?q=gumboot&type=product
2|Body|BOD|/collections/hi-vis
3|Hi-vis vests||/collections/hi-vist-vest
3|Disposable coveralls||/search?q=disposable+coverall&type=product
3|Welding and chemical protective wear||/search?q=welding&type=product
2|Fall protection|FAL|/collections/safety-harness
3|Harnesses||/collections/safety-harness
3|Lanyards||/search?q=lanyard&type=product
3|Anchors||/search?q=anchor&type=product
1|Workplace safety|SAF|/collections/mediq|ml-cert-tape-v2.jpg
2|First aid|FAD|/collections/mediq
3|Kits||/collections/mediq
3|Refills||/search?q=refill&type=product
2|Signs and barriers|SGN|/search?q=sign&type=product
3|Safety signs||/search?q=sign&type=product
3|Tape||/search?q=tape&type=product
3|Cones||/search?q=cone&type=product
2|Fire and spill|FIR|/search?q=fire&type=product
3|Extinguishers||/search?q=extinguisher&type=product
3|Fire blankets||/search?q=fire+blanket&type=product
3|Spill kits||/search?q=spill+kit&type=product
1|Accessories|ACC|/collections/accessories|ml-banner-tactical-v8.jpg
2|Caps and hats||/collections/smart-casual-hats
2|Socks||/collections/socks
2|Belts||/collections/corporate-belts
2|Bags||/collections/tactical-bags
2|Name badges||/search?q=name+badge&type=product
1|Services|SRV|/pages/custom|ml-embroidery-machine.jpg
2|Embroidery||/pages/embroidery
2|Name printing||/pages/uv-dtf-stickers
2|Logo setup||/pages/custom
2|Alterations||/pages/contact
M|New arrivals||/collections/newest-products
M|Bestsellers||/collections/best-selling-products
M|Clearance||/collections/fast-sale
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
  for (const f of rows(CATALOGUE)) {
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
      list.push({ key, title, handle, image, intro, url: link || `/collections/${handle}?view=industry` });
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
