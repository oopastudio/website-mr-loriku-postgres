import { allProducts, catalogVersion } from './catalog';
import { hasPrice } from './format';
import type { Product } from './types';

// "Pairs well with" (Han, 2 Dec 2026): items from other categories that complete the outfit or kit,
// shown under "You may also like" on the product page. Boots get socks, work pants, gloves and a hard hat;
// a shirt gets pants, a belt and boots; a chef jacket gets an apron, chef pants and a hat; and so on.
// One product per category, same brand first, then the same fit (women's / men's / kids), in stock and priced.

type Group =
  | 'boots' | 'socks' | 'workpants' | 'shorts' | 'shirts' | 'polos' | 'tees' | 'jackets' | 'vests' | 'hoodies'
  | 'hats' | 'hardhats' | 'gloves' | 'glasses' | 'ear' | 'belts' | 'coveralls' | 'chefjackets' | 'aprons'
  | 'scrubtops' | 'scrubpants' | 'blouses' | 'skirts' | 'ties' | 'rain' | 'dresses';

// Checked in order; the first match wins
const RULES: [Group, RegExp][] = [
  ['dresses', /\bdress(es)?\b/],
  ['socks', /\bsocks?\b/],
  ['hardhats', /hard hat|safety helmet|\bhelmet/],
  ['gloves', /\bgloves?\b/],
  ['glasses', /glasses|goggles|safety spec|eye ?saver|eyewear/],
  ['ear', /ear (muff|plug|protection)|earmuff|earplug/],
  ['belts', /\bbelts?\b/],
  ['ties', /\bties?\b/],
  ['aprons', /\bapron\b/],
  ['boots', /\bboots?\b|\bshoes?\b|footwear|runner|clog/],
  ['chefjackets', /chef (jacket|coat)/],
  ['scrubtops', /scrub (top|tunic)|scrubs top/],
  ['scrubpants', /scrub pant/],
  ['coveralls', /coverall|overall|bib and brace|boiler suit/],
  ['rain', /rain (jacket|pant)|wet weather/],
  ['shorts', /\bshorts\b/],
  ['workpants', /\bpants?\b|trouser|cargo|jeans?\b|chino/],
  ['skirts', /\bskirts?\b/],
  ['blouses', /blouse/],
  ['polos', /\bpolo\b/],
  ['tees', /\btee\b|t-shirt|singlet/],
  ['hoodies', /hood|fleece|jumper|pullover|sweat(er|shirt)/],
  ['vests', /\bvest\b|jerkin/],
  ['jackets', /jacket|coat|softshell|bomber/],
  ['shirts', /shirt/],
  ['hats', /\bhat\b|\bcaps?\b(?! sleeve)|beanie|bucket|legionnaire|chef hat|skull cap/],
];

const PAIRS: Partial<Record<Group, Group[]>> = {
  boots: ['socks', 'workpants', 'gloves', 'hardhats'],
  socks: ['boots', 'workpants', 'shirts', 'gloves'],
  workpants: ['shirts', 'belts', 'boots', 'socks'],
  shorts: ['shirts', 'belts', 'boots', 'socks'],
  shirts: ['workpants', 'belts', 'boots', 'hats'],
  polos: ['workpants', 'belts', 'boots', 'hats'],
  tees: ['shorts', 'workpants', 'boots', 'hats'],
  jackets: ['shirts', 'workpants', 'boots', 'gloves'],
  vests: ['shirts', 'workpants', 'boots', 'hardhats'],
  hoodies: ['tees', 'workpants', 'boots', 'hats'],
  rain: ['workpants', 'boots', 'gloves', 'hats'],
  coveralls: ['boots', 'gloves', 'glasses', 'hardhats'],
  hardhats: ['glasses', 'ear', 'gloves', 'vests'],
  gloves: ['glasses', 'hardhats', 'ear', 'boots'],
  glasses: ['gloves', 'hardhats', 'ear', 'vests'],
  ear: ['glasses', 'hardhats', 'gloves', 'vests'],
  belts: ['workpants', 'shirts', 'boots', 'socks'],
  chefjackets: ['aprons', 'workpants', 'hats', 'boots'],
  aprons: ['chefjackets', 'workpants', 'hats', 'boots'],
  scrubtops: ['scrubpants', 'boots', 'jackets', 'socks'],
  scrubpants: ['scrubtops', 'boots', 'jackets', 'socks'],
  blouses: ['skirts', 'workpants', 'jackets', 'boots'],
  skirts: ['blouses', 'jackets', 'boots', 'belts'],
  ties: ['shirts', 'workpants', 'jackets', 'belts'],
  hats: ['shirts', 'workpants', 'boots', 'glasses'],
};

const text = (p: Product) => `${p.product_type} ${p.title}`.toLowerCase();

function groupOf(p: Product): Group | null {
  const t = text(p);
  // Product type first (more reliable), then the title
  for (const [g, re] of RULES) if (re.test(p.product_type.toLowerCase())) return g;
  for (const [g, re] of RULES) if (re.test(t)) return g;
  return null;
}

function fitOf(p: Product): 'kids' | 'womens' | 'adult' {
  const t = `${p.title} ${p.tags.join(' ')}`.toLowerCase();
  if (/\b(kid|kids|youth|junior|child|children|boys|girls)\b/.test(t)) return 'kids';
  if (/\b(women|womens|women's|ladies|lady|maternity)\b/.test(t)) return 'womens';
  return 'adult';
}

const isHiVis = (p: Product) => /hi[- ]?vis|high[- ]?vis|fluoro|reflective/.test(text(p));
const buyable = (p: Product) => p.variants.some((v) => v.available && hasPrice(v.price));

let index: Map<Group, Product[]> | null = null;
let indexVersion = -1; // rebuilt when the catalogue is reloaded (lib/catalog-sync.ts)
function byGroup(): Map<Group, Product[]> {
  if (index && indexVersion === catalogVersion()) return index;
  indexVersion = catalogVersion();
  index = new Map();
  for (const p of allProducts()) {
    if (!buyable(p) || !p.images.length) continue;
    const g = groupOf(p);
    if (!g) continue;
    const list = index.get(g) ?? [];
    list.push(p);
    index.set(g, list);
  }
  return index;
}

/** Up to `limit` products from complementary categories, one per category. */
export function pairsFor(product: Product, limit = 4, exclude: Product[] = []): Product[] {
  const g = groupOf(product);
  const wanted = g ? PAIRS[g] : null;
  if (!wanted) return [];
  const fit = fitOf(product);
  const hiVis = isHiVis(product);
  const skip = new Set([product.id, ...exclude.map((p) => p.id)]);
  const out: Product[] = [];
  for (const want of wanted) {
    const pool = (byGroup().get(want) ?? []).filter((p) => !skip.has(p.id));
    // Kids only with kids, and adult items with adult items
    const fitting = pool.filter((p) => (fitOf(p) === 'kids') === (fit === 'kids'));
    const score = (p: Product) =>
      (p.vendor === product.vendor ? 4 : 0) + (fitOf(p) === fit ? 2 : 0) + (hiVis && isHiVis(p) ? 1 : 0) +
      (want === 'workpants' && /work|cargo|drill|utility|trade/i.test(p.title) && !/jogger|track|sweat/i.test(p.title) ? 3 : 0);
    // Stable choice: best score, then the catalogue's own order
    const pick = fitting.reduce<Product | null>((best, p) => (!best || score(p) > score(best) ? p : best), null);
    if (pick) {
      out.push(pick);
      skip.add(pick.id);
    }
    if (out.length >= limit) break;
  }
  return out;
}
