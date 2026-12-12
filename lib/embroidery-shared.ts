// Embroidery order flow (Han, 3 Dec 2026): embroidery is an add-on to a store product or to the customer's own
// garment (dropped off at the Dili shop). Types and fixed lists shared by the wizard, the cart and checkout.
// Prices come from the "Embroidery - Logo" and "Embroidery - Name / Plain Text" products (lib/embroidery.ts);
// no extra fees, no quantity discounts. UV DTF stickers stay with hard-surface items and aren't part of this.

export type EmbSize = { id: number; title: string; label: string; price: number }; // price in cents
export type EmbPrices = {
  logo: EmbSize[]; // smallest first
  setup: Record<number, EmbSize>; // logo size variant id -> its one-off setup fee
  text: EmbSize[];
};

// 'saved': one of the logos saved on the customer's account (Han, 4 Dec 2026); 'on-file' is from carts made before that
export type LogoSource = 'upload' | 'saved' | 'on-file' | 'email';

/** One logo in the order (Han, 3 Dec 2026: an order can have several, e.g. the company logo on the chest and
 *  a client's logo on the sleeve). Each has its own file, size and positions, and a new logo its own setup fee. */
export type EmbLogo = {
  source: LogoSource;
  file: string | null; // staff path of the uploaded logo (for a saved logo, filled in at checkout from the account)
  saved?: number | null; // the saved logo's id, when source is 'saved'
  size: number | null; // logo size variant id
  positions: string[]; // no position is used by two logos
};

/** One text in the order (Han, 3 Dec 2026: one spot per logo or text): the same text on every item, or a name per
 *  item, at its own size on its own spot. An order can have several, each on a different spot. */
export type EmbText = {
  text: string; // the same text on every item ('' when each item has its own name)
  names: EmbName[]; // a different name on each item (crews); empty otherwise
  size: number | null; // text size variant id
  position: string;
  colour?: string; // thread colour name from THREAD_COLOURS (Han, 11 Dec 2026); '' or missing on older carts
};

/** What travels on the cart (the "_Job" property of the group's first service line) and reaches checkout. */
export type EmbJob = {
  own: boolean; // the customer's own items, dropped off at the shop
  items: string; // "Navy polo × 10" or "Hi Vis Polo – L × 4, XL × 2"
  count: number; // garments in the group
  logos: EmbLogo[]; // empty when it's text only
  texts: EmbText[]; // empty when it's logos only; never two on one spot
  note: string;
};

/** The job as carts made before 3 Dec 2026 carry it: one text at most, in single fields. Checkout still reads it. */
export type LegacyEmbJob = Omit<EmbJob, 'texts'> & { text: string; textSize: number | null; names: EmbName[]; textPosition: string };

/** A logo card in the wizard (Han, 3 Dec 2026: one spot per logo or text). A card is one spot; "same" reuses an
 *  earlier card's logo (`same` is that card's id) for no second setup fee. */
export type LogoCard = { id: number; source: LogoSource | 'same'; same: number | null; file: string | null; saved?: number | null; size: number | null; position: string | null };

/** Turns the wizard's logo cards into the job's logos: each "same" card's spot joins its original's positions, so
 *  the job keeps one entry (and one setup fee) per distinct logo. `of` maps each card id to its logo's index.
 *  Cards without a spot, and "same" cards whose original isn't there, are left out. */
export function mergeLogoCards(cards: LogoCard[]): { logos: EmbLogo[]; of: Record<number, number> } {
  const logos: EmbLogo[] = [];
  const of: Record<number, number> = {};
  for (const c of cards) {
    if (c.source === 'same') continue;
    of[c.id] = logos.length;
    logos.push({ source: c.source, file: c.source === 'upload' ? c.file : null, ...(c.source === 'saved' ? { saved: c.saved ?? null } : {}), size: c.size, positions: c.position ? [c.position] : [] });
  }
  for (const c of cards) {
    if (c.source !== 'same' || c.same == null || of[c.same] == null || !c.position) continue;
    of[c.id] = of[c.same];
    logos[of[c.same]].positions.push(c.position);
  }
  return { logos, of };
}

/** One item's name: the store variant it goes on (null for the customer's own items) and a label like "M #2". */
export type EmbName = { v: number | null; item: string; name: string };

export const EMB_GROUP = '_Embroidery';
export const EMB_JOB = '_Job';

/** Garments customers can bring in, and where each can be embroidered. (Han, 3 Dec 2026: garment styles) one entry
 *  per kind of garment, so the preview draws it; "Something else" is gone. */
const SHIRT_SPOTS = ['Left chest', 'Right chest', 'Left arm', 'Right arm', 'Back', 'Back of neck'];
const JACKET_SPOTS = ['Left chest', 'Right chest', 'Left arm', 'Right arm', 'Back'];
export const OWN_TYPES: { id: string; label: string; positions: string[] }[] = [
  { id: 'tshirt', label: 'T-shirt', positions: SHIRT_SPOTS },
  { id: 'polo', label: 'Polo', positions: SHIRT_SPOTS },
  { id: 'workshirt', label: 'Work shirt', positions: SHIRT_SPOTS },
  { id: 'jacket', label: 'Jacket', positions: JACKET_SPOTS },
  { id: 'hoodie', label: 'Hoodie', positions: JACKET_SPOTS },
  { id: 'vest', label: 'Hi-vis vest', positions: ['Left chest', 'Right chest', 'Back'] },
  { id: 'cap', label: 'Cap or hat', positions: ['Front', 'Left side', 'Right side', 'Back'] },
  { id: 'apron', label: 'Apron', positions: ['Chest', 'Pocket'] },
];
/** The types the wizard offered before 3 Dec 2026. Orders and carts made with them stay readable and keep their
 *  positions; the wizard no longer offers them. ('jacket' was "Jacket or hoodie"; it is now "Jacket".) */
export const LEGACY_OWN_TYPES: { id: string; label: string; positions: string[] }[] = [
  { id: 'shirt', label: 'Shirt, polo or T-shirt', positions: SHIRT_SPOTS },
  { id: 'jacket', label: 'Jacket or hoodie', positions: JACKET_SPOTS },
  { id: 'other', label: 'Something else', positions: ['Front', 'Back'] },
  { id: 'bag', label: 'Bag', positions: ['Front'] }, // no longer offered (Han, 11 Dec 2026)
];
/** An own-item type's label, current or legacy ("shirt" → "Shirt, polo or T-shirt"). */
export const ownTypeLabel = (id: string) => OWN_TYPES.find((t) => t.id === id)?.label ?? LEGACY_OWN_TYPES.find((t) => t.id === id)?.label ?? id;

export const TEXT_MAX = 40;
export const NAME_MAX = 30;
export const NOTE_MAX = 300;
export const MAX_POSITIONS = 4; // per logo (one per card, "same as" cards included)
export const MAX_TEXTS = 8; // more than any garment has spots
export const MAX_LOGOS = 4;
export const MAX_ITEMS = 500;

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

// (Han, 3 Dec 2026: logos are uploaded as PNG only.) The first eight bytes of every real PNG file; the browser's
// type and the file name can be anything, so the server checks these.
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
export const isPng = (b: Uint8Array) => b.length >= 8 && PNG_SIGNATURE.every((x, i) => b[i] === x);
export const PNG_ONLY = 'Upload your logo as a PNG file. A PNG with a transparent background works best.';
/** The browser-side check before uploading: the type or, when the browser gives none, the extension. */
export const looksLikePng = (f: { name: string; type: string }) => /\.png$/i.test(f.name) && (f.type === '' || f.type === 'image/png');

// (Han, 3 Dec 2026: the preview shows the logo at its real size, "based on the website".) How wide each size
// stitches, in cm. The website's Embroidery - Logo / Position products say a chest embroidery is "approximately
// 80-90mm wide", and the Name / Plain Text option is "80-90mm": so the small logo and a name are 8.5 cm. The site
// states no size for a large logo; that stays a working figure (20 cm). Text is sized by its spot (spotAreaCm).
const SIZE_CM: [RegExp, number][] = [[/small/i, 8.5], [/large|big/i, 20], [/name|text/i, 8.5]];
export const sizeCm = (label: string): number | null => SIZE_CM.find(([re]) => re.test(label))?.[1] ?? null;
/** (Han, 3 Dec 2026: names and company names aren't sized differently.) Embroidered text has one letter height,
 *  about 1.2 cm (a working figure), and is kept inside its spot's area: longer text gets smaller letters. */
export const TEXT_LETTER_CM = 1.2;
/** The width of a spot's area, in cm: the dashed box on the preview, and the most text or logo it holds. */
export const spotAreaCm = (position: string, type: string | null) => placementCm(100, position, type) * 0.85;
/** "Small logo" → "Small", "Large, detailed logo" → "Large, detailed". */
export const sizeWords = (label: string) => label.replace(/\s*logo$/i, '');

/** Garment width across the chest (or the cap's front panel, the bag's face), in cm, by item type. Store items
 *  are shirts and polos. Fixed references for the preview only. */
export const GARMENT_WIDTH_CM: Record<string, number> = {
  tshirt: 50, polo: 50, workshirt: 50, jacket: 56, hoodie: 56, vest: 56, apron: 60, cap: 20, toque: 20, beanie: 20, brimhat: 20, bag: 40,
  shirt: 50, other: 50, // legacy types (Han, 3 Dec 2026: garment styles)
};
// (Han, 3 Dec 2026: logos must look real on the preview.) The widest a logo or text is stitched at each spot:
// a "Large" logo on the chest is stitched at chest size, not 20 cm. Industry-typical widths, in cm.
const MAX_AT_CM: [RegExp, number][] = [
  [/chest|pocket/i, 10], [/arm|sleeve/i, 8], [/neck/i, 8], [/^back$/i, 28], [/^front$/i, 25], [/side/i, 6],
];
const CAP_MAX_CM: Record<string, number> = { Front: 12, Back: 7, 'Left side': 6, 'Right side': 6, Side: 6 };
// (Han, 11 Dec 2026) the band of a chef's hat, the cuff of a beanie, the crown of a brimmed hat
const HAT_MAX_CM: Record<string, number> = { toque: 8, beanie: 8, brimhat: 7 };
/** How wide a mark of `cm` is actually stitched at `position` on this item type. */
export function placementCm(cm: number, position: string, type: string | null): number {
  const max = type === 'cap' ? CAP_MAX_CM[position] : type && HAT_MAX_CM[type] ? HAT_MAX_CM[type] : MAX_AT_CM.find(([re]) => re.test(position))?.[1];
  return max ? Math.min(cm, max) : cm;
}
/** (Han, 11 Dec 2026) Logo sizes offered at a spot: the smallest always, a larger one only when it is stitched
 *  wider there than the smallest. On an arm (8 cm) Small and Large both come out 8 cm, so only Small is offered. */
export function logoSizeFits(label: string, all: string[], position: string, type: string | null): boolean {
  const cm = sizeCm(label);
  const sizes = all.map(sizeCm).filter((n): n is number => n != null);
  if (cm == null || !sizes.length) return true;
  const smallest = Math.min(...sizes);
  return cm === smallest || placementCm(cm, position, type) > placementCm(smallest, position, type);
}
/** The share of the garment's width a mark `cm` wide takes, 0–1 (Han, 3 Dec 2026). */
export function sizeFraction(cm: number, type: string | null): number {
  const across = GARMENT_WIDTH_CM[type ?? 'shirt'] ?? GARMENT_WIDTH_CM.shirt;
  if (!(cm > 0)) return 0;
  return Math.min(1, cm / across);
}

// ---------- (Han, 3 Dec 2026: garment styles) ----------
// "Separate designs for T-Shirts, Polos, Work shirts and etc." and "long sleeve, short sleeve and etc.": the preview
// draws the kind of garment and its sleeves. For the drawing only; the item types and their positions don't change.

export type GarmentStyle = 'tshirt' | 'polo' | 'workshirt' | 'jacket' | 'hoodie' | 'vest' | 'apron';
export type Sleeve = 'short' | 'long' | 'none';

export const STYLE_LABELS: Record<GarmentStyle, string> = {
  tshirt: 'T-shirt', polo: 'Polo', workshirt: 'Work shirt', jacket: 'Jacket', hoodie: 'Hoodie', vest: 'Hi-vis vest', apron: 'Apron',
};
export const SLEEVE_LABELS: Record<Sleeve, string> = { short: 'Short sleeve', long: 'Long sleeve', none: 'Sleeveless' };

const STYLES: GarmentStyle[] = ['tshirt', 'polo', 'workshirt', 'jacket', 'hoodie', 'vest', 'apron'];
/** The drawing for an own-item type: its id is the style; the old "shirt" is drawn as a polo, "jacket" as a jacket. */
export const ownStyle = (type: string): GarmentStyle | null => (STYLES as string[]).includes(type) ? (type as GarmentStyle) : type === 'shirt' ? 'polo' : null;
/** Own item types whose sleeves the customer chooses (short or long); jackets and hoodies are long, the vest has none. */
export const OWN_SLEEVE_CHOICE = ['tshirt', 'polo', 'workshirt'];

/** The sleeves a style has when nothing says otherwise. */
export const defaultSleeve = (style: GarmentStyle): Sleeve =>
  style === 'vest' || style === 'apron' ? 'none' : style === 'jacket' || style === 'hoodie' ? 'long' : 'short';

// Matched in this order, so "Softshell Vest" is a vest, "Tee Shirt" a T-shirt and "Long Sleeve Polo" a polo
const STYLE_RULES: [RegExp, GarmentStyle][] = [
  [/\baprons?\b/, 'apron'],
  [/\bvests?\b|\bbodywarmer\b/, 'vest'],
  [/\bhood(ie|y|ed)s?\b/, 'hoodie'],
  [/\bjackets?\b|\bparkas?\b|\bresponder hi-vis\b|\bsoft ?shell\b|\bcoats?\b|\b(rain|duty) ?shells?\b|\bshell jackets?\b|\bcardigans?\b|\bfull ?zip\b|\bsherpa\b|\bmid-?layer\b(?!.*\bpullover\b)/, 'jacket'],
  // (Han, 11 Dec 2026) a jumper, sweatshirt or fleece without a hood is drawn as a long sleeve top, not a hoodie
  [/\bjumpers?\b|\bfleec(e|y)\b|\bpullover\b|\bsweat(er|shirt|s)?\b|\bmid-?layer\b/, 'tshirt'],
  [/\bpolos?\b|\brugby\b/, 'polo'],
  // (Han, 11 Dec 2026) singlets and tank tops are sleeveless T-shirts; scrub tops, tunics and knit tops are T-shirts;
  // a blouse buttons up like a shirt
  [/\bsinglets?\b|\btank ?tops?\b|\bscrubs? tops?\b|\btunics?\b|\bknit tops?\b/, 'tshirt'],
  [/\bblouses?\b/, 'workshirt'],
  [/\btees?\b|\bt-? ?shirts?\b/, 'tshirt'],
  // "shirt" with work, drill or button, or a long sleeve shirt; any other plain "shirt" is a button-up shirt too
  [/\bshirts?\b/, 'workshirt'],
];
const LONG = /\blong ?sleeved?\b|\bl\/s\b|\bls\b/;
// long sleeved unless the title says otherwise
const LONG_KIND = /\brugby\b|\bjumpers?\b|\bfleec(e|y)\b|\bpullover\b|\bsweat(er|shirt|s)?\b|\bmid-?layer\b|\bcardigans?\b/;
const SLEEVELESS = /\bsleeveless\b|\bsinglets?\b|\btank ?tops?\b|\bracer ?back\b/;
const SHORT = /\bshort ?sleeved?\b|\bs\/s\b|\bss\b/;

/** (Han, 11 Dec 2026) Hats, each with its own drawing: a baseball-style cap, a chef's toque, a beanie (also chef's
 *  skull caps, flat tops and head wraps) and a wide-brimmed hat. A hard hat is safety gear and a "cap sleeve" is a
 *  sleeve, not hats. */
export type HatKind = 'cap' | 'toque' | 'beanie' | 'brimhat';
const HAT = /\b(caps?|snapbacks?|truckers?|hats?|beanies?|toques?|head ?wraps?)\b/;
function hatOf(t: string): HatKind | null {
  if (!HAT.test(t)) return null;
  if (/\bbeanies?\b|\bflat ?top\b|\bchef'?s? (vented )?caps?\b|\bhead ?wraps?\b|\bskull ?caps?\b/.test(t)) return 'beanie';
  if (/\btoques?\b|\bchef'?s? (pleated )?hats?\b|\bfrench chef\b/.test(t)) return 'toque';
  if (/\b(straw|sun|bucket|bush|boonie|wide ?brim(med)?) hats?\b|\bboonies?\b/.test(t)) return 'brimhat';
  return 'cap';
}
// boots' steel or composite toe caps, a cap light and a helmet's "V-Gard cap" aren't hats either
const clean = (t: string) => t.toLowerCase().replace(/\bhard ?hats?\b|\bcap ?sleeved?\b|\b(steel|composite|scuff|toe) caps?\b|\bcap lights?\b|\bv-gard\b.*$/g, '');
/** The kind of hat a store product is, from its title (then its product type and tags), or null if it isn't one. */
export function hatKind(title: string, extra = ''): HatKind | null {
  return hatOf(clean(title)) ?? hatOf(clean(`${title} ${extra}`));
}
/** A store product that is a hat of any kind, so it gets a hat drawing and the hat's spots. */
export const isCapItem = (text: string): boolean => hatKind(text) != null;
/** The spots on each kind of hat: only a cap has sides and a back to stitch on. */
export const hatPositions = (k: HatKind): string[] => (k === 'cap' ? CAP_POSITIONS : ['Front']);

/** (Han, 11 Dec 2026) Store items with no drawing are not offered for embroidery: pants, shorts, skirts, coveralls
 *  and dresses, and things that aren't clothing (ties, belts, socks, shoes, knee pads, signs, tea towels...). An item
 *  named as a top as well ("Jacket + Pants") is drawn as that top and stays. */
const NO_DRAWING_TYPES = /^(pants|shorts|jeans|skirts|coveralls and overalls|dresses|ties and scarves|belts|socks|shoes|knee pads|safety lighting and signs|print and sewing supplies)$/i;
const NO_DRAWING = /\b(pants?|trousers?|shorts|jeans|skirts?|skorts?|culottes?|joggers?|leggings|salopettes?|bib (and|&) brace|overalls?|coveralls?|rain ?suits?|dress(es)?|neckerchiefs?|scar(f|ves)|buttons?|tea ?towels?|belts?|socks|ties|tie|knee ?pads?)\b/i;
const TOP_WORD = /\b(jackets?|cardigans?|jumpers?|sweat(er|shirt)s?|pullovers?|fleece|shirts?|polos?|tees?|t-? ?shirts?|tops?|hoodies?|vests?|singlets?|blouses?|tunics?|parkas?|coats?|aprons?|jumpers?)\b/i;
export function hasNoDrawing(title: string, productType = ''): boolean {
  if (NO_DRAWING_TYPES.test(productType.trim())) return true;
  return NO_DRAWING.test(title) && !TOP_WORD.test(title) && !hatKind(title);
}
export const CAP_POSITIONS = OWN_TYPES.find((t) => t.id === 'cap')!.positions;

/** The drawing for a store product, from its title (then its product type and tags): polo, short sleeve, when
 *  nothing matches. */
export function garmentStyle(title: string, extra = ''): { style: GarmentStyle; sleeve: Sleeve } {
  const t = title.toLowerCase();
  const x = extra.toLowerCase();
  const style = STYLE_RULES.find(([re]) => re.test(t))?.[1] ?? STYLE_RULES.find(([re]) => re.test(x))?.[1] ?? 'polo';
  const base = defaultSleeve(style);
  if (base === 'none') return { style, sleeve: base };
  const sleeve: Sleeve = SLEEVELESS.test(t) ? 'none' : LONG.test(t) ? 'long' : SHORT.test(t) ? 'short' : LONG_KIND.test(t) || LONG.test(x) ? 'long' : base;
  return { style, sleeve };
}

/** "Polo, long sleeve", "Hoodie": what the staff read on an own-item order. */
export const styleText = (style: GarmentStyle, sleeve: Sleeve) =>
  `${STYLE_LABELS[style]}${sleeve !== 'none' && (sleeve !== defaultSleeve(style) || OWN_SLEEVE_CHOICE.includes(style)) ? `, ${SLEEVE_LABELS[sleeve].toLowerCase()}` : ''}`;

/** (Han, 11 Dec 2026) The name staff see when they open or save a customer's logo: order number, which logo (L1, L2),
 *  its spots and its size, e.g. ORD-26-01042-L1-left-chest-8cm.png. Set when the order is placed, never by the
 *  customer; the stored file keeps its own name, so saved logos and the till still find it. */
export function logoFileName(orderNo: string, n: number, positions: string[], cm: number | null, ext: string): string {
  const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const parts = [slug(orderNo).toUpperCase(), `L${n}`, positions.map(slug).filter(Boolean).join('+'), cm ? `${cm}cm` : ''].filter(Boolean);
  return `${parts.join('-').slice(0, 140)}.${ext}`;
}

// ---------- (Han, 11 Dec 2026) thread colours for text ----------

/** The thread colours text can be stitched in. */
export const THREAD_COLOURS: { name: string; hex: string }[] = [
  { name: 'White', hex: '#ffffff' },
  { name: 'Black', hex: '#111111' },
  { name: 'Silver grey', hex: '#a7a9ac' },
  { name: 'Navy', hex: '#1f2a5a' },
  { name: 'Royal blue', hex: '#2251b8' },
  { name: 'Sky blue', hex: '#7fb7e6' },
  { name: 'Red', hex: '#c8102e' },
  { name: 'Maroon', hex: '#6d1a2a' },
  { name: 'Orange', hex: '#f26b1d' },
  { name: 'Gold', hex: '#d4a12a' },
  { name: 'Yellow', hex: '#ffd400' },
  { name: 'Green', hex: '#1e7a3c' },
];
export const threadHex = (name: string | null | undefined) => THREAD_COLOURS.find((t) => t.name === name)?.hex ?? null;

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** How strongly a thread stands out on the fabric (WCAG contrast ratio, 1 to 21). */
export const threadContrast = (thread: string, fabric: string) => {
  const [a, b] = [lum(thread), lum(/^#[0-9a-f]{6}$/i.test(fabric) ? fabric : '#ffffff')];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
/** The threads that stand out on this fabric, strongest first (up to four, always at least two), then the rest. */
export function threadChoices(fabric: string): { recommended: { name: string; hex: string }[]; others: { name: string; hex: string }[] } {
  const ranked = THREAD_COLOURS.map((t) => ({ ...t, c: threadContrast(t.hex, fabric) })).sort((x, y) => y.c - x.c);
  const strong = ranked.filter((t, i) => i < 2 || (i < 4 && t.c >= 4.5));
  const names = new Set(strong.map((t) => t.name));
  const strip = ({ name, hex }: { name: string; hex: string }) => ({ name, hex });
  return { recommended: strong.map(strip), others: THREAD_COLOURS.filter((t) => !names.has(t.name)) };
}
