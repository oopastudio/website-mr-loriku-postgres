// Port of snippets/ml-industries.liquid: industry collections and their suggested kits. Feeds the home
// page tab row (ml-industry-tabs); also usable by the Industries menu and the industry collection view.
//   industry: key, title, collection handle, image file (Shopify Files), one-line intro, optional link
//   kit:      industry key, kit group title, collection handle the products come from

export type Industry = { key: string; title: string; collection: string; image: string; intro: string; link?: string };
export type KitGroup = { industry: string; title: string; collection: string };

export const INDUSTRIES: Industry[] = [
  { key: 'construction', title: 'Construction', collection: 'kinggee-100', image: 'ml-banner-hi-vis-v8.jpg', intro: 'Hi-vis, boots, hard hats and work shirts for site crews.' },
  { key: 'oil-gas', title: 'Oil and gas', collection: 'coveralls', image: 'ml-banner-hi-vis-v4.jpg', intro: 'Flame-resistant coveralls and certified PPE for rigs and plants.', link: '/pages/oil-gas' },
  { key: 'hospitality', title: 'Hospitality', collection: 'hospitality', image: 'ml-banner-hospitality-v8.jpg', intro: 'Chef whites, aprons and front-of-house uniforms.' },
  { key: 'healthcare', title: 'Healthcare', collection: 'medical-uniforms', image: 'ml-banner-medical-v8.jpg', intro: 'Scrubs and clinic uniforms in sizes for the whole team.' },
  { key: 'schools', title: 'Schools', collection: 'school-uniforms', image: 'ml-banner-activewear-v8.jpg', intro: 'Shirts, skirts, pants and sportswear for students.' },
  { key: 'security', title: 'Security', collection: 'tactical-gear', image: 'ml-banner-tactical-v7.jpg', intro: 'Duty shirts, pants and jackets for guards and patrol teams.' },
  { key: 'government', title: 'Government and NGOs', collection: 'business-corporate', image: 'ml-hero-team-quote.jpg', intro: 'Branded uniforms and field kits for offices and programmes.' },
];

export const KITS: KitGroup[] = [
  { industry: 'construction', title: 'Workwear', collection: 'kinggee-100' },
  { industry: 'construction', title: 'Hi-vis', collection: 'hi-vis' },
  { industry: 'construction', title: 'Head protection', collection: 'safety-helmet' },
  { industry: 'construction', title: 'Safety boots', collection: 'work-boots' },
  { industry: 'oil-gas', title: 'Coveralls', collection: 'fire-coveralls' },
  { industry: 'oil-gas', title: 'Hand protection', collection: 'safety-gloves' },
  { industry: 'oil-gas', title: 'Eye protection', collection: 'safety-glasses' },
  { industry: 'oil-gas', title: 'Safety boots', collection: 'work-boots' },
  { industry: 'hospitality', title: 'Chef wear', collection: 'chefs-uniform' },
  { industry: 'hospitality', title: 'Aprons', collection: 'apron' },
  { industry: 'hospitality', title: "Chef's hats", collection: 'chef-hats' },
  { industry: 'healthcare', title: 'Scrubs', collection: 'medical-uniforms' },
  { industry: 'healthcare', title: 'First aid', collection: 'mediq' },
  { industry: 'schools', title: 'School uniforms', collection: 'school-uniforms' },
  { industry: 'schools', title: 'Polos and tees', collection: 'polos-tees' },
  { industry: 'schools', title: 'Sportswear', collection: 'sportwear' },
  { industry: 'security', title: 'Shirts', collection: 'mens-tactical-shirts' },
  { industry: 'security', title: 'Pants', collection: 'tactical-pants' },
  { industry: 'security', title: 'Jackets', collection: 'outerwear' },
  { industry: 'security', title: 'Bags', collection: 'tactical-bags' },
  { industry: 'government', title: 'Corporate shirts', collection: 'blouse' },
  { industry: 'government', title: 'Trousers', collection: 'corporate-pants' },
  { industry: 'government', title: 'Polos', collection: 'polos-tees' },
  { industry: 'government', title: 'Hi-vis vests', collection: 'hi-vist-vest' },
];

/** Industry page link: the optional override, else the collection's industry view. */
export const industryUrl = (i: Industry) => i.link || `/collections/${i.collection}?view=industry`;
