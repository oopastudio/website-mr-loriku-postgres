// Shop-facing colour and size filters. The catalogue has 565 colour names (Navy, Dark Navy, Midnight
// Navy, NAVY, Ink Navy…) and about 300 size values (XXL and 2XL, Small and S, 97R and 97S, one size /
// OSFA / FRE / Fit for All, and spreadsheet-mangled ranges like "04-Jun" for 4-6). The filters show
// colour families and cleaned sizes instead; the products' own variant values are not changed.
// Plain data and functions, safe to import from server and client components.
import type { Product } from './types';

// ---------- colour ----------

export const COLOUR_FAMILIES = [
  'Black', 'White', 'Grey', 'Navy', 'Blue', 'Green', 'Red', 'Orange', 'Yellow', 'Pink', 'Purple', 'Brown', 'Khaki and tan', 'Camo', 'Other',
] as const;
export type ColourFamily = (typeof COLOUR_FAMILIES)[number];

// Checked in order on the main colour (the first of "Orange/Navy"); the first match wins. Patterns and
// named shades come before the plain hue words they contain ("Black Graphite" is black, "Steel Blue" blue).
const COLOUR_RULES: [RegExp, ColourFamily][] = [
  [/camo|multicam|realtree/, 'Camo'],
  [/navy|marin|\bink\b|peacoat|midnight/, 'Navy'],
  [/fluoro (yellow|lime)|traffic yellow/, 'Yellow'],
  [/pink|rose|fuchsia|magenta|raspberry|blush|peach|watermelon/, 'Pink'],
  [/purple|grape|amethyst|lilac|lavender|plum|iris|mulberry/, 'Purple'],
  [/blue|royal|\bsky\b|cobal|cyan|aqua|teal|turquoise|denim|chambray|indigo|bemini|regatta|stonewash/, 'Blue'],
  [/green|lime|olive|sage|forest|bottle|jade|emerald|kelly|army|ranger|moss|rifle|kiwi|mint|\bod\b|fatigue|kombu|\bmos\b/, 'Green'],
  [/red|maroon|burgundy|cardinal|cherry|crimson|claret|merlot|wine|poppy|brick|chili|lava/, 'Red'],
  [/orange|melon|rust|ochre/, 'Orange'],
  [/yellow|gold|honey|mustard/, 'Yellow'],
  [/brown|choc|coyote|mocha|chestnut|cinnamon|pecan|mushroom|latte|auburn|umber|cedar|camel|taupe|kangaroo/, 'Brown'],
  [/khaki|\btan\b|sand|stone|beige|wheat|bone|desert|dune|bedrock/, 'Khaki and tan'],
  [/black|obsidian|cinder|onyx/, 'Black'],
  [/grey|gray|charcoal|silver|slate|graphite|gun ?(metal|powder)|pewter|steel|marle|\bash\b|smoke|nickel|platinum|carbon|flint|asphalt|titan|wolf|volcanic|storm|tundra|heather/, 'Grey'],
  [/white|ivory|ecru|snow|natural|vanilla|cream|marshmallow/, 'White'],
];

/** The colour family a variant colour belongs to, by its main (first) colour. */
export function colourFamily(value: string): ColourFamily {
  const main = value.toLowerCase().split(/\/| & /)[0].trim();
  for (const [re, family] of COLOUR_RULES) if (re.test(main)) return family;
  return 'Other';
}

// ---------- size ----------

const LETTERS = ['4XS', '3XS', '2XS', 'XS', 'XS/S', 'S', 'S/M', 'M', 'M/L', 'L', 'L/XL', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '6/7XL', '7XL', '8XL', '8/9XL', '9XL', '10XL', '10/11XL'];
const WORDS: Record<string, string> = {
  xxxs: '3XS', xxs: '2XS', xxl: '2XL', xxxl: '3XL', '2x': '2XL', small: 'S', medium: 'M', large: 'L',
  'extra large': 'XL', xlarge: 'XL', xxlarge: '2XL', '04-jun': '4-6', '08-oct': '8-10', 'dec-14': '12-14',
};
const ONE_SIZE = /^(one ?size|osfa|os|fre|free ?size|1 ?sz|fit for all)$/i;

/** A size value cleaned for the filter and the cards ("XXL" → "2XL", "97R" → "97", "OSFA" → "One size"),
 *  or null for values that are not a garment or shoe size (logo sizes, sticker dimensions, pack sizes). */
export function sizeLabel(value: string): string | null {
  const v = value.trim().replace(/\.$/, '');
  if (ONE_SIZE.test(v)) return 'One size';
  const w = WORDS[v.toLowerCase()];
  if (w) return w;
  const up = v.toUpperCase();
  if (LETTERS.includes(up)) return up;
  const fit = v.match(/^(\d{1,3}(?:\.5)?)\s*-?\s*[RSLW]$/i); // waist and shoe fittings: 97R, 87S, 74L, 7.5-W
  if (fit) return fit[1];
  if (/^\d{1,3}(\.5)?$/.test(v)) return String(parseFloat(v));
  if (/^\d{1,2}-\d{1,2}$/.test(v)) return v; // kids' ranges: 4-6, 7-10
  return null;
}

const sizeRank = (s: string) => {
  const i = LETTERS.indexOf(s);
  if (i >= 0) return i;
  if (s === 'One size') return LETTERS.length;
  return LETTERS.length + 1 + parseFloat(s);
};
/** Sorts sizes the way a size chart reads: XS before S before M…, then One size, then numbers. */
export const bySize = (a: string, b: string) => sizeRank(a) - sizeRank(b) || a.localeCompare(b);

// ---------- per product ----------

export type FacetName = 'color' | 'size' | 'waist' | 'shoe_size';
const cache = new WeakMap<Product, Record<FacetName, string[]>>();

/** The colour families and cleaned sizes a product offers, split into garment size, waist and shoe size. */
export function productFacets(p: Product): Record<FacetName, string[]> {
  const hit = cache.get(p);
  if (hit) return hit;
  const out: Record<FacetName, Set<string>> = { color: new Set(), size: new Set(), waist: new Set(), shoe_size: new Set() };
  const footwear = p.product_type === 'Boots' || p.product_type === 'Shoes';
  // Men's work pants and jeans are sized by waist (28–44 in, 67–147 cm); women's pants by dress size (4–26).
  const bottoms = ['Pants', 'Jeans', 'Shorts', 'Coveralls and overalls'].includes(p.product_type);
  for (const o of p.options) {
    const name = o.name.trim().toLowerCase();
    if (/^colou?r$/.test(name)) for (const v of o.values) out.color.add(colourFamily(v));
    else if (name.includes('size')) {
      for (const v of o.values) {
        const s = sizeLabel(v);
        if (!s) continue;
        const n = /^\d+(\.5)?$/.test(s) ? parseFloat(s) : null;
        if (footwear || name === 'shoe size' || (n != null && s.includes('.'))) {
          if (n == null || n <= 16) out.shoe_size.add(s); // UK/US shoe sizes; drops stray waist values on boots
        } else if (bottoms && n != null && n >= 28) out.waist.add(s);
        else if (n == null || n <= 26) out.size.add(s); // letters, One size, dress and kids' sizes 0–26
        // Larger numbers on tops are collar (37–48) or chest (87–142) sizes: shown on the product, not filtered.
      }
    }
  }
  const done = { color: [...out.color], size: [...out.size].sort(bySize), waist: [...out.waist].sort(bySize), shoe_size: [...out.shoe_size].sort(bySize) };
  cache.set(p, done);
  return done;
}

/** A colour or size filter value from a link: an old exact value ("Dark Navy", "XXL") mapped to the new one. */
export function facetParam(name: string, v: string): string {
  if (name === 'color') return (COLOUR_FAMILIES as readonly string[]).includes(v) ? v : colourFamily(v);
  if (name === 'size' || name === 'waist' || name === 'shoe_size') return sizeLabel(v) ?? v;
  return v;
}
