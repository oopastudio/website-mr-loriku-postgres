// The catalogue tree from snippets/ml-catalogue.liquid (one node per line:
// level | title | code | link | image). Used by the breadcrumbs, the subcategory tiles and the
// listing sidebar. Keep in sync with the theme snippet; it is the single source for the category tree.

export const CATALOGUE_TEXT = `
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

export type CatalogueNode = { level: '1' | '2' | '3' | 'M'; title: string; code: string; url: string; image: string };

export const CATALOGUE: CatalogueNode[] = CATALOGUE_TEXT.trim()
  .split('\n')
  .map((line) => {
    const f = line.trim().split('|');
    return { level: f[0] as CatalogueNode['level'], title: f[1] ?? '', code: f[2] ?? '', url: f[3] ?? '', image: f[4] ?? '' };
  });

/** Index of the first non-merchandising node linking to `url`, or -1. */
export function findNode(url: string): number {
  return CATALOGUE.findIndex((n) => n.level !== 'M' && n.url === url);
}
