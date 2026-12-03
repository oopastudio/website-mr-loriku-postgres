import fs from 'node:fs';
import path from 'node:path';
import type { Product } from './types';

// Size guides per brand (Han, 2 Dec 2026). The charts in data/size-guides.json are copied from each
// brand's own published size chart (the source URL is kept with every chart); nothing is estimated.
// A product gets its brand's charts for its kind of garment (tops, bottoms, coveralls or footwear),
// with the chart for its fit (men's, women's, kids) first. No chart for the brand: no size guide link.

export type SizeChart = {
  id: string;
  title: string;
  applies_to?: string;
  gender?: 'mens' | 'womens' | 'kids' | 'unisex' | string;
  measure?: 'body' | 'garment' | 'foot' | string;
  unit?: string;
  columns: string[];
  rows: string[][];
  source?: string;
  source_note?: string;
  /** Style codes the chart was measured on; when set, it only applies to those styles (JB's wear). */
  styles?: string[];
};
type BrandCharts = { brand: string; charts: SizeChart[] };
export type SizeGuide = { brand: string; kind: Kind; charts: SizeChart[] };

type Kind = 'tops' | 'bottoms' | 'coveralls' | 'footwear' | 'belts';

const FILE = path.join(process.cwd(), 'data', 'size-guides.json');
let cache: { mtime: number; byBrand: Map<string, BrandCharts> } | null = null;

// Chart brand names vs the catalogue's vendor names ("5.11 Tactical" vs "5.11", "NNT Uniforms" vs "NNT")
const ALIAS: Record<string, string> = { bizcollection: 'fashionbiz', bizcorporate: 'fashionbiz', bizcorporates: 'fashionbiz', bizcare: 'fashionbiz', fashionbizbizcollectionbizcorporatesbizcare: 'fashionbiz', '511tactical': '511', nntuniforms: 'nnt', dncworkwear: 'dnc', catcaterpillar: 'cat', caterpillar: 'cat', jbswear: 'jbswear', steelbluesafety: 'steelblue' };
const brandKey = (s: string) => {
  const k = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return ALIAS[k] ?? k;
};

function load(): Map<string, BrandCharts> {
  try {
    const mtime = fs.statSync(FILE).mtimeMs;
    if (cache?.mtime === mtime) return cache.byBrand;
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { brands: BrandCharts[] };
    const byBrand = new Map<string, BrandCharts>();
    for (const b of data.brands) {
      // 'product' charts measure the item itself (e.g. a boot sole), not the wearer: not a size guide
      const charts = b.charts.filter((c) => c.columns?.length && c.rows?.length && c.measure !== 'product');
      if (!charts.length) continue;
      const key = brandKey(b.brand);
      const had = byBrand.get(key); // "5.11" clothing and "5.11 Tactical" footwear are one brand
      byBrand.set(key, { brand: had?.brand ?? b.brand, charts: [...(had?.charts ?? []), ...charts] });
    }
    cache = { mtime, byBrand };
    return byBrand;
  } catch {
    return new Map();
  }
}

const FOOT = /boot|shoe|footwear|runner|trainer|sneaker|clog|sandal/;
const COVER = /coverall|overall|boiler|bib and brace|bib & brace/;
// "Short sleeve" is a top: shorts only as the plural word
const BOTTOM = /pant|\bshorts\b|jean|skirt|trouser|cargo|chino|legging|culotte/;
const TOP = /\btops?\b|shirt|polo|\btees?\b|t-shirt|jacket|coat|hood|vest|knit|fleece|blouse|scrub|outerwear|jumper|singlet|tunic|jerkin|cardigan|pullover|sweat|chest/;
const BELT = /\bbelts?\b/;

/** What a product is: the first match wins (a "jacket with pants" set is a top). */
function kindOf(text: string): Kind {
  const t = text.toLowerCase();
  if (BELT.test(t)) return 'belts';
  if (FOOT.test(t)) return 'footwear';
  if (COVER.test(t)) return 'coveralls';
  if (BOTTOM.test(t) && !/shirt|polo|jacket|coat|blouse|\btee\b/.test(t)) return 'bottoms';
  return 'tops';
}

/** What a chart covers: every kind its title mentions ("Women's (tops, pants, skirts)" is both). */
function kindsOfChart(c: SizeChart): Set<Kind> {
  const t = `${c.title} ${c.applies_to ?? ''}`.toLowerCase();
  const k = new Set<Kind>();
  if (BELT.test(t)) k.add('belts');
  if (FOOT.test(t) || c.measure === 'foot' || c.measure === 'conversion') k.add('footwear');
  if (COVER.test(t)) k.add('coveralls');
  if (BOTTOM.test(t)) k.add('bottoms');
  if (TOP.test(t)) k.add('tops');
  if (!k.size) k.add('tops');
  return k;
}

function genderOf(text: string): 'mens' | 'womens' | 'kids' | null {
  const t = text.toLowerCase();
  if (/\b(kid|kids|youth|junior|child|children|boys|girls)\b/.test(t)) return 'kids';
  if (/\b(women|womens|women's|ladies|lady|maternity)\b/.test(t)) return 'womens';
  if (/\b(men|mens|men's)\b/.test(t)) return 'mens';
  return null;
}

/** The size guide for a product, or null when its brand has no chart for this kind of item. */
export function sizeGuideFor(product: Product): SizeGuide | null {
  const sized = product.options.some((o) => /size|waist|fit/i.test(o.name) && o.values.length > 1);
  if (!sized) return null;
  const brand = load().get(brandKey(product.vendor || ''));
  if (!brand) return null;

  const kind = kindOf(`${product.product_type} ${product.title}`);
  const want = genderOf(product.title) ?? genderOf(product.tags.join(' ')) ?? 'mens';
  const chartGender = (c: SizeChart) => (c.gender as string) || genderOf(c.title) || 'unisex';
  const skus = new Set(product.variants.map((v) => (v.sku || '').toUpperCase().split(/[^A-Z0-9]/)[0]).filter(Boolean));

  const usable = brand.charts.filter((c) => {
    if (c.styles?.length && !c.styles.some((st) => skus.has(st.toUpperCase()))) return false;
    // Kids' charts only on kids' items, and kids' items only get kids' charts
    return (chartGender(c) === 'kids') === (want === 'kids');
  });
  let charts = usable.filter((c) => kindsOfChart(c).has(kind));
  // Coveralls without their own chart are sized by chest
  if (!charts.length && kind === 'coveralls') charts = usable.filter((c) => kindsOfChart(c).has('tops') && /chest/i.test(c.columns.join(' ')));
  // Brands that publish inches and cm: show the cm chart (Timor-Leste measures in cm)
  const ids = new Set(charts.map((c) => c.id));
  charts = charts.filter((c) => !ids.has(`${c.id}-cm`));
  if (!charts.length) return null;

  const rank = (c: SizeChart) => {
    const g = chartGender(c);
    if (g === want) return 0;
    if (g === 'unisex') return 1;
    return 2;
  };
  const sorted = [...charts].sort((a, b) => rank(a) - rank(b)).slice(0, 4);
  return { brand: product.vendor || brand.brand, kind, charts: sorted }; // shown as the shop names the brand
}
