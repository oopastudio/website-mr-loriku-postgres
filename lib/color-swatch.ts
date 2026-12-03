// Colour swatches for the product page (Han, 2 Dec 2026): round swatches like Uniqlo's, built from the
// colour name. Two-tone names ("Orange/Navy") split the circle; patterns (camo, check, plaid) get a
// pattern; anything unknown falls back to a neutral swatch (the name is still shown above the swatches).

// Longer names are matched first, so "dark navy" wins over "navy".
const HEX: Record<string, string> = {
  black: '#111111', 'matt black': '#1a1a1a', 'triple black': '#111111', 'pencil black': '#1c1c1c', obsidian: '#1b1d22', cinder: '#2e2b2a',
  white: '#ffffff', 'uniform white': '#fbfbf8', snow: '#f3f3f3', ivory: '#f6f1e3', cream: '#f2e8d0', ecru: '#efe6d2', vanilla: '#f3e6c4', bone: '#e7dfcc', natural: '#e9dfc9', marshmallow: '#f4efe6',
  navy: '#1f2a44', 'dark navy': '#141c30', 'midnight navy': '#141a2c', 'pacific navy': '#1d2b45', 'french navy': '#1c2541', 'ink navy': '#1a2035', 'fire navy': '#1b2440', 'oiled navy': '#1d2638', 'junior navy': '#1f2a44', peacoat: '#202a3b', 'navy dusk': '#2a3550', midnight: '#191970', 'midnight blue': '#191d3a', ink: '#1e2233', marine: '#1f3354', marinie: '#1f3354', 'navy chambray': '#3a4a66', 'navy melange': '#3a4357', 'navy marle': '#3b4559',
  blue: '#2f5fb3', 'dark blue': '#1f3f7a', 'mid blue': '#3d6fb6', 'light blue': '#a9c8e8', lightblue: '#a9c8e8', 'pale blue': '#c7dbef', 'sky blue': '#87bde6', sky: '#8cc3ea', 'baby blue': '#bcd8f0', 'ice blue': '#d4e8f5', royal: '#2443a8', 'royal blue': '#2443a8', cobalt: '#1f4fbf', 'cobalt blue': '#1f4fbf', 'deep cobalight': '#1f4fbf', 'electric blue': '#1f6fe0', 'french blue': '#3b6fc4', 'steel blue': '#4a6f94', 'storm blue': '#4f6a86', storm: '#5b6e80', 'alaskan blue': '#5aa4d8', 'patriot blue': '#23336b', 'ensign blue': '#2b3d63', 'mineral blue': '#5b7fa0', 'carbon blue': '#34495e', 'petrol blue': '#235466', 'indigo blue': '#2d3e75', indigo: '#33407a', 'spring blue': '#6fb2e0', 'grey blue': '#6d7f91', 'blue slate': '#5d7187', 'dusty blue': '#8aa3bb', 'strong blue': '#1f55b5', 'academy blue': '#24407a', 'legion blue': '#2b3b5c', 'charcoal blue': '#3a4655', 'turquoise blue': '#2fb5c4', 'aqua blue': '#3fc1d0', 'bemini blue': '#4b8fd0', 'bemini-blue': '#4b8fd0', 'turkish blue': '#2b8fbf', 'chambray blue': '#7f97b3', 'blue chambray': '#7f97b3', chambray: '#8ea3bd', 'silver chambray': '#a9b3bd', 'light blue chambray': '#a7bdd4', denim: '#3b5878', 'blue denim': '#3b5878', 'dark denim': '#273a52', 'denim marle': '#5a6f88', 'dark wash indigo': '#25324f', stonewash: '#6d86a3', 'fire med blue': '#3d64a8', breeze: '#a9cbe0', regatta: '#2b5e8c', blueblood: '#25356b', 'blue duck': '#3b5d7a',
  cyan: '#1fb3d6', aqua: '#3cc6d2', teal: '#1f7f80', turquoise: '#30c0c6', jade: '#1f9a7a', 'jade green': '#1f9a7a',
  grey: '#8a8d91', gray: '#8a8d91', 'light grey': '#c8cacc', 'dark grey': '#5a5d61', 'grey marle': '#a3a5a8', 'heather grey': '#a7a9ac', 'steel grey': '#6e7378', 'silver grey': '#b5b8bb', 'silver gray': '#b5b8bb', 'graphite grey': '#4b4e52', 'overcast grey': '#9a9ea2', 'titan grey': '#5e6266', 'gun metal grey': '#4a4d50', 'grey smoke': '#8f9295', smoke: '#7d8084',
  charcoal: '#3b3d40', 'charcoal marle': '#55585c', 'charcoal matte': '#3b3d40', graphite: '#47494c', 'graphite marle': '#5d6064', 'graphite black': '#2b2c2e', 'black graphite': '#2b2c2e', 'black marle': '#3a3b3d', 'dark grey carbon': '#3d3f42', gunmetal: '#4a4d52', 'gun powder': '#3e4147', slate: '#5f6b75', pewter: '#8c8f91', silver: '#c0c2c4', platinum: '#d6d6d4', nickel: '#9a9b96', steel: '#7a8086', flint: '#6c6c6a', volcanic: '#4a4646', '13% marle': '#a8aaad', 'snow marle': '#e2e2e2', 'army marle': '#6b6f55', 'pink marle': '#e3b8c4', mirror: '#b9c2cc', diamond: '#e9eef2',
  red: '#c8202f', 'dark red': '#8f1a22', 'vintage red': '#a3262b', 'range red': '#b3262b', 'ranger red': '#9e2a2b', cherry: '#b0182c', cardinal: '#9d1c2b', crimson: '#b01b2e', poppy: '#e0432f', 'red bourbon': '#7b2a25', 'fired brick': '#8c3a2c', maroon: '#6b1d28', burgundy: '#6e1f2f', claret: '#6c1f2c', merlot: '#6a1e2c', 'chili peppers': '#a8261e', watermelon: '#f06a6a', raspberry: '#c2185b',
  orange: '#f26a1b', 'burnt orange': '#c75a1e', 'rail orange': '#f26a1b', 'vic rail orange': '#f26a1b', 'fluoro orange': '#ff6a13', melon: '#f58a5f', 'soft melon': '#f6a582', peach: '#f7c1a1', rust: '#a64b26', amber: '#d9921c', 'canyon sunset': '#d4683a', lava: '#c4442a',
  yellow: '#f2c81f', 'fluoro yellow': '#e5f227', 'fluoro yellow lime': '#d9f227', 'traffic yellow': '#f2c400', gold: '#d4a62a', 'old gold': '#b8952d', honey: '#d9a23b', ochre: '#c88f2c',
  lime: '#c3e03b', 'fluoro lime': '#d6f230', 'neon green': '#7cf23a', green: '#2e8b3f', 'kelly green': '#2f9e44', emerald: '#1f8a5a', 'forest green': '#1f4d2e', forest: '#1f4d2e', 'bottle green': '#174a32', bottle: '#174a32', 'hunter green': '#2a5b3a', 'dynasty green': '#1f6b52', 'eden green': '#2f7a4e', 'kiwi green': '#8dbf3f', 'pea green': '#8aa83c', 'sage green': '#9aa98b', sage: '#9aa98b', 'light sage': '#b8c4a8', 'clean sage': '#a5b29a', 'desert sage': '#a6a98c', 'green mist': '#b8cdb8', olive: '#6b6b3a', moss: '#6f7046', mos: '#6f7046', army: '#4b5320', 'military green': '#4b5320', 'od green': '#4f5a33', 'ranger green': '#4a5240', 'rifle green': '#414a3a', 'tdu green': '#4f5a3a', 'field green': '#5b6448', 'trekking green': '#556048', 'tank green': '#4d5440', 'kombu green': '#3a4031', 'slate green': '#4f5f55', 'sheriff green': '#4a5a3c', 'surgical green': '#6d9c8f', 'le green': '#3c4a36', 'jasper green': '#4b6650', 'lorikeet green': '#3fae49', greenzone: '#5a6346', fatigue: '#5c5f45', underbrush: '#5d5a3f', python: '#6b6a4c',
  khaki: '#b5a27a', 'light khaki': '#cbbd97', 'epic khaki': '#a99470', 'tdu khaki': '#a58f6c', stone: '#c2b59b', 'dark stone': '#9c907a', sand: '#d6c5a1', 'sand dune': '#c9b48e', sandstone: '#d0bf9f', standstorm: '#c7b08c', wheat: '#d8c39a', tan: '#b48a5a', 'desert tan': '#c29d6d', 'acu tan': '#b9a37e', 'badlands tan': '#a8835a', 'silver tan': '#bfb39b', coyote: '#8d6e4a', 'dark coyote': '#6e5638', desert: '#c8ad84', beige: '#d9c8a9', taupe: '#8b7d6b', mushroom: '#a39886', latte: '#c2a383', camel: '#c19a6b', dune: '#cdb58f', bedrock: '#8a7f72', tundra: '#9a8f7e', 'silver birch': '#c7c1b3', kangaroo: '#9b7653', pecan: '#8a5a3b', chestnut: '#7b4a2e', cinnamon: '#9c5a33', auburn: '#7d3a22', brown: '#6b4630', 'classic brown': '#6b4630', 'rustic brown': '#7a4f33', 'battle brown': '#5e4a37', 'major brown': '#5b4433', 'umber brown': '#5f4330', 'dark horse brown': '#4a3326', 'brown duck': '#8a6a45', chocolate: '#4a2e22', choc: '#4a2e22', mocha: '#6b4b3a', napa: '#5a3a2a', moose: '#5b4636', 'soft clay': '#b98b6e', 'burnt ochre': '#b36a2c',
  purple: '#5b2d82', 'purple reign': '#4b2a7b', grape: '#5a2d6b', amethyst: '#8a5cb4', lilac: '#c3a6d8', iris: '#6a5acd', lavender: '#b9a7d6', 'lavender cove': '#a99bc9', mulberry: '#6e2a52', blackberry: '#3d2236', magenta: '#c2187a', fuchsia: '#d6247f',
  pink: '#f2a3bd', 'hot pink': '#ff4f9a', 'light pink': '#f7c6d6', 'baby pink': '#f6cbd8', 'soft pink': '#f3c9cf', 'dusty rose': '#c99199', blush: '#efc3c0', musk: '#e8a4b5',
  spartan: '#5a5d4a', 'tdu ranger': '#4a5240', bosun: '#2e3a4f', grenade: '#4f5338', cedar: '#3b2a22', 'cedar black': '#26201c', wolf: '#8d8f8f', asphalt: '#4a4b4d', castlerock: '#6a6c70', gull: '#9fa2a3', 'nine iron': '#4b4e4f', 'honey reset': '#d9a23b', 'smoke lens': '#4a4f55', 'clear lens': '#e8eef2', clear: '#e8eef2', turbulence: '#4e5559', gum: '#b5814b', ash: '#b2b2ae', 'silver wash': '#c6c8ca', 'black heather': '#2e2f31', 'sage green heather': '#9aa98b', 'sand dune heather': '#c9b48e', 'pacific navy heather': '#2c3a55', 'titan grey heather': '#6b6f73',
};
const KEYS = Object.keys(HEX).sort((a, b) => b.length - a.length);

const CAMO = 'radial-gradient(circle at 30% 30%, #6b6a4c 0 22%, transparent 23%), radial-gradient(circle at 70% 60%, #4a3f2e 0 20%, transparent 21%), radial-gradient(circle at 40% 80%, #2f3324 0 15%, transparent 16%), #8a8564';
const CHECK = (a: string, b: string) =>
  `repeating-linear-gradient(0deg, ${a} 0 4px, transparent 4px 8px), repeating-linear-gradient(90deg, ${a} 0 4px, ${b} 4px 8px)`;
const MULTI = 'conic-gradient(#e53935, #fbc02d, #43a047, #1e88e5, #8e24aa, #e53935)';

function solid(part: string): string | null {
  const p = part.toLowerCase().replace(/fluro/g, 'fluoro').replace(/\s+/g, ' ').trim();
  if (HEX[p]) return HEX[p];
  for (const k of KEYS) if (new RegExp(`(^|[^a-z])${k.replace(/[.*+?^${}()|[\]\\%]/g, '\\$&')}([^a-z]|$)`).test(p)) return HEX[k];
  return null;
}

/** CSS background for a colour swatch, or null when the name isn't a colour we know. */
export function swatchBackground(name: string): string | null {
  const n = name.toLowerCase();
  if (/camo|multicam|realtree/.test(n)) return /black/.test(n) ? 'radial-gradient(circle at 30% 30%, #3a3a3a 0 22%, transparent 23%), radial-gradient(circle at 70% 65%, #555 0 18%, transparent 19%), #1c1c1c' : CAMO;
  if (/multi|assorted|spots/.test(n)) return MULTI;
  if (/check|plaid|gingham|stripe|pinstripe/.test(n)) {
    const parts = n.split(/[/&]| and /).map((x) => solid(x.replace(/check|plaid|gingham|stripe|pinstripe|ground|small|piping|\d/g, ''))).filter(Boolean) as string[];
    const a = parts[0] ?? '#2f5fb3';
    const b = parts[1] ?? '#ffffff';
    return /stripe/.test(n) ? `repeating-linear-gradient(90deg, ${a} 0 3px, ${b} 3px 7px)` : CHECK(`${a}99`, b);
  }
  const colours = n
    .split(/\s*\/\s*|\s+&\s+/)
    .map(solid)
    .filter(Boolean) as string[];
  if (!colours.length) return null;
  if (colours.length === 1) return colours[0];
  if (colours.length === 2) return `linear-gradient(135deg, ${colours[0]} 0 50%, ${colours[1]} 50% 100%)`;
  return `conic-gradient(${colours[0]} 0 33.3%, ${colours[1]} 0 66.6%, ${colours[2]} 0 100%)`;
}

/** True for very light colours that need a visible edge on white. */
export function isLight(bg: string): boolean {
  const m = bg.match(/^#([0-9a-f]{6})$/i);
  if (!m) return /#f|#e|#d[0-9a-f]/i.test(bg.slice(0, 40)) && !/conic|radial/.test(bg);
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 215;
}
