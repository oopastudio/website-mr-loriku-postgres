// Catalogue clean-up rules (Nov 2026 review): one way of writing product titles and brands, and a suggested
// home in the category tree for products imported without one. Pure functions, used by
// scripts/catalogue-review.ts (the review sheet) and scripts/catalogue-apply.ts (applies them, with an undo).
//
// Title rule: gender + model + item type (+ one key detail). Brand, colour and size live in their own fields.
// Gender is one of Men's, Women's, Kids, Unisex. Title Case, abbreviations spelt out, no ® or ™.

export type Confidence = 'unchanged' | 'high' | 'medium' | 'low';

// ---- Brands ----

const BRAND_FIX: Record<string, string> = {
  "jb's wear": "JB's Wear", 'syzmik': 'Syzmik', 'kinggee': 'KingGee', 'biz corporate': 'Biz Corporate', 'mr.loriku': 'Mr. Loriku',
  'original s.w.at': 'Original S.W.A.T.', '5.11': '5.11 Tactical', 'benchmark': 'Benchmark', 'winning sprint': 'Winning Spirit',
  'portwest': 'Portwest', 'ausie ties': 'Aussie Ties', 'narcisio rodriguez': 'Narciso Rodriguez',
};
/** Shops the stock was bought from, not the brand that made it. */
const RETAILERS = ['bunnings warehouse', 'ikea', 'anaconda', 'shopee indonesia', 'golden valu'];

export function cleanBrand(vendor: string): { brand: string; note?: string } {
  const v = vendor.trim();
  if (RETAILERS.includes(v.toLowerCase())) return { brand: v, note: 'This is the shop it was bought from, not the brand: enter the maker' };
  return { brand: BRAND_FIX[v.toLowerCase()] ?? v };
}

// ---- Titles ----

/** Brand names as they appear at the start of imported titles. */
const BRAND_PREFIXES = ["JB's", 'JBs', 'Bisley', 'NNT', 'FIVE.11', '5.11 Tactical', '5.11', 'Syzmik', 'KingGee', 'King Gee', 'Hard Yakka', 'Portwest', 'MSA', 'Altama', 'DNC', 'Club Chef', 'Chef Works', 'Biz Collection', 'Biz Corporate', 'Biz Care', 'Stencil', 'Original S.W.A.T.', 'Original SWAT', 'Steel Blue', 'ProChoice', 'Magnum', 'CAT', '3M', 'Bolle', 'ESS', 'Nike', 'Gildan', 'Bonds', 'Ritemate', 'Salomon'];
const KEEP_UPPER = new Set(['FR', 'UV', 'PPE', 'DTF', 'PVC', 'LED', 'USB', 'ESS', 'MSA', 'NNT', 'DNC', 'CAT', 'AT', 'II', 'III', 'IV', 'XL', 'XXL', 'D+N', 'ATAC', 'TDU', 'EMS', 'ID', 'PU', 'TPU', 'AU', 'USA', 'UPF', 'GPS', 'RFID', 'SR', 'PX', 'GTX', 'LT', 'HD']);
const SMALL = new Set(['and', 'with', 'of', 'for', 'in', 'on', 'the', 'a', 'to', 'or', 'by', 'x']);
const GENDER: [RegExp, string][] = [
  [/\b(?:mens|men's|men|male)\b/gi, "Men's"],
  [/\b(?:womens|women's|women|ladies|ladies'|lady's|female)\b/gi, "Women's"],
  [/\b(?:kids|kid's|youth|boys|girls|childrens|children's)\b/gi, 'Kids'],
  [/\bunisex\b/gi, 'Unisex'],
];
const FIXES: [RegExp, string, string][] = [
  [/\bS\/S\b/gi, 'Short Sleeve', 'abbreviation spelt out'],
  [/\bL\/S\b/gi, 'Long Sleeve', 'abbreviation spelt out'],
  [/\b(?:hi[- ]?vis|hv)\b/gi, 'Hi-Vis', 'Hi-Vis spelt one way'],
  [/\(?\bD\+N\b\)?/gi, 'Day/Night', 'abbreviation spelt out'],
  [/\bW\/shirt\b/gi, 'Work Shirt', 'abbreviation spelt out'],
  [/\bSZ\b/g, 'Side Zip', 'abbreviation spelt out'],
  [/\bWP\b/g, 'Waterproof', 'abbreviation spelt out'],
  [/\bC\/back\b/gi, 'Cotton Back', 'abbreviation spelt out'],
  [/\b(\d+)G\b/g, '$1g', ''],
  [/\banti[- ]?fogf?\b/gi, 'Anti-Fog', 'spelling fixed'],
  [/\bgoogles?\b/gi, 'Goggles', 'spelling fixed'],
  [/\bt[- ]?shirt\b/gi, 'T-Shirt', ''],
  [/\btee\b/gi, 'Tee', ''],
];
/** Words that say what the item is; a title without one gets a "needs an item type" note. */
export const ITEM_WORDS = /\b(shirts?|blouses?|polos?|tees?|t-shirts?|t-tops?|singlets?|tops?|jackets?|vests?|coats?|softshells?|parkas?|hoodies?|fleeces?|jumpers?|pullovers?|sweaters?|sweatshirts?|cardigans?|knits?|zippies|pants?|trousers?|jeans|chinos?|shorts?|skirts?|dresses|dress|leggings?|joggers?|coveralls?|overalls?|bib|boots?|shoes?|sneakers?|runners?|trainers?|gumboots?|caps?|hats?|beanies?|visors?|belts?|bags?|backpacks?|packs?|wallets?|holsters?|pouch(es)?|socks?|gloves?|glasses|spectacles?|goggles|earmuffs?|plugs?|earplugs?|respirators?|masks?|aprons?|scrubs?|ties?|scarf|scarves|neckers?|kits?|labels?|transfers?|stickers?|buttons?|straps?|towels?|flags?|lights?|harness(es)?|lanyards?|helmets?|carriers?|epaulettes?|badges?|covers?|pads?|blankets?|defenders?|oxfords?|specs?|goggles?|shields?|faceshields?|jeans?|underpants|briefs|smocks?|tunics?|gilets?|cargos?|jerkins?|suits?|blazers?|waistcoats?)\b/i;

const ITEM_WORD = new RegExp(`^${ITEM_WORDS.source}$`, 'i');

/** "HELLO-WORLD (SOFTSHELL)" → "Hello-World (Softshell)"; leaves mixed-case words, codes and numbers alone. */
function caseWord(w: string, first: boolean): string {
  const letters = w.replace(/[^A-Za-z]/g, '');
  if (!letters || /\d/.test(w)) return w; // numbers and codes
  const upper = letters === letters.toUpperCase(), lowerOnly = letters === letters.toLowerCase();
  if (!upper && !lowerOnly) return w; // mixed case is written on purpose: CoolMax, McKenzie, Detroit
  if (upper && (KEEP_UPPER.has(letters) || /^([A-Z]\.){2,}/.test(w))) return w; // FR, UV, A.T.A.C.
  if (upper && letters.length === 1 && !first) return w;
  const lower = w.toLowerCase();
  if (!first && SMALL.has(lower)) return lower;
  return lower.replace(/(^|[-/("'“])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase()).replace(/'S\b/g, "'s");
}

/** A colour name as it goes on the end of a title: "GREY GROUND/WHITE CHECK" → "Grey Ground/White Check". */
export function cleanColour(c: string): string {
  const w = c.trim().replace(/\s+/g, ' ');
  return w === w.toUpperCase() || w === w.toLowerCase() ? w.split(' ').map((x, i) => caseWord(x.toLowerCase(), i === 0)).join(' ') : w;
}

export type TitleSuggestion = { title: string; gender: string | null; changes: string[]; confidence: Confidence; note?: string };

export function cleanTitle(original: string, opts: { colours?: Set<string> } = {}): TitleSuggestion {
  const changes = new Set<string>();
  // Judged on the original: the fixes below add mixed-case words (Short Sleeve, Hi-Vis)
  const words = original.split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w));
  const shouting = words.filter((w) => w === w.toUpperCase()).length / Math.max(1, words.length) >= 0.6;
  let t = original;
  const step = (re: RegExp, to: string, why: string) => { const n = t.replace(re, to); if (n !== t) { t = n; if (why) changes.add(why); } };

  step(/[®™©]/g, '', '® and ™ removed');
  step(/\s+/g, ' ', '');
  t = t.trim();
  // Brand at the start of the title
  for (const b of BRAND_PREFIXES.sort((a, z) => z.length - a.length)) {
    const re = new RegExp(`^${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s+wear)?\\s+`, 'i');
    if (b === '3M' && /^3M\s+(taped|reflective|scotchlite)/i.test(t)) continue; // 3M tape on another maker's garment
    if (re.test(t) && t.replace(re, '').trim().length > 2) { t = t.replace(re, ''); changes.add('brand removed'); break; }
  }
  // Colour after a dash at the end ("Safety Shoes - Black"): colour is a variant
  const dash = t.match(/\s+[-–]\s+([A-Za-z /]+)$/);
  if (dash && opts.colours?.has(dash[1].trim().toLowerCase())) { t = t.slice(0, dash.index); changes.add('colour removed (it is a variant)'); }
  for (const [re, to, why] of FIXES) step(re, to, why);

  // Gender: every spelling to one word, moved to the front
  let gender: string | null = null;
  const before = t;
  for (const [re, g] of GENDER) {
    if (re.test(t)) { gender = gender && gender !== g ? 'Unisex' : g; t = t.replace(re, ' '); }
    re.lastIndex = 0;
  }
  t = t.replace(/\s*\/\s*(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  if (gender) {
    t = `${gender} ${t}`;
    if (t.toLowerCase() !== before.toLowerCase()) changes.add('gender written one way, at the front');
  }

  // Capitals: only titles written mostly in capitals are re-cased; in other titles, words in capitals are
  // acronyms or model codes (Stryke LT PDU, TTMC-W) and stay as they are
  // An item word in capitals is never an acronym ("210 POLO")
  const cased = t.split(' ').map((w, i) => (shouting || w === w.toLowerCase() || ITEM_WORD.test(w) ? caseWord(w, i === 0) : w)).join(' ');
  if (cased !== t) { if (t === t.toUpperCase() || /\b[A-Z]{4,}\b/.test(t)) changes.add('capitals fixed'); t = cased; }
  t = t.replace(/\s+/g, ' ').trim();

  const list = [...changes];
  if (t === original.trim()) return { title: t, gender, changes: [], confidence: 'unchanged' };
  const cosmetic = list.every((c) => c === 'capitals fixed' || c === '® and ™ removed');
  let confidence: Confidence = cosmetic ? 'high' : 'medium';
  let note: string | undefined;
  if (!ITEM_WORDS.test(t)) { confidence = 'low'; note = 'No item type in the title: add what it is (e.g. Boot, Pant)'; }
  return { title: t, gender, changes: list, confidence, note };
}

/** What a product in each category is, for titles that don't say ("Alpha Fury 8 Side Zip" in duty boots).
 *  Only categories where one noun fits everything in them. */
export const CATEGORY_ITEM: Record<string, string> = {
  'FTW-SAB': 'Safety Boot', 'FTW-SAS': 'Safety Shoe', 'FTW-GUM': 'Gumboot', 'FTW-DUT': 'Boot', 'FTW-WOS': 'Shoe',
  'PPE-EYE-SAG': 'Safety Glasses', 'PPE-EYE-GOG': 'Goggles', 'PPE-EAR-EAA': 'Earmuffs', 'PPE-EAR-EAR': 'Earplugs', 'PPE-HED-HAH': 'Hard Hat',
  'PPE-HND-GPG': 'Gloves', 'PPE-HND-CRG': 'Gloves', 'PPE-HND-CHG': 'Gloves', 'PPE-HND-DIG': 'Gloves', 'PPE-HND-ELG': 'Gloves', 'PPE-BOD-HVV': 'Hi-Vis Vest',
  'PPE-FAL-HAR': 'Harness', 'WRK-SHT-POS': 'Polo', 'WRK-SHT-WOS': 'Work Shirt', 'WRK-PNT-SHO': 'Shorts', 'WRK-PNT-WOP': 'Work Pant', 'WRK-PNT-CAP': 'Cargo Pant',
  'WRK-JKT-WOJ': 'Jacket', 'WRK-JKT-VES': 'Vest', 'ACC-SOC': 'Socks', 'ACC-BEL': 'Belt', 'UNI-HOS-APR': 'Apron', 'UNI-TAC-JAC': 'Jacket', 'UNI-COR-JAC': 'Jacket',
};

/** Adds the category's item word to a title without one, without repeating words it already ends with
 *  ("... Side Zip Safety" + "Safety Boot" → "... Side Zip Safety Boot"). */
export function withItemType(title: string, path: string | null): string {
  const noun = path ? CATEGORY_ITEM[path] : undefined;
  if (!noun || ITEM_WORDS.test(title)) return title;
  const t = title.split(' '), n = noun.split(' ');
  for (let k = Math.min(n.length - 1, t.length); k > 0; k--) {
    if (t.slice(-k).join(' ').toLowerCase() === n.slice(0, k).join(' ').toLowerCase()) return [...t, ...n.slice(k)].join(' ');
  }
  return `${title} ${noun}`;
}

// ---- Categories ----

/** Categories this review proposes to add (path, name, parent). Footwear moves out of PPE. */
export const NEW_CATEGORIES: { path: string; name: string; note: string }[] = [
  { path: 'FTW', name: 'Footwear', note: 'New top level; PPE › Foot moves here' },
  { path: 'FTW-SAB', name: 'Safety boots', note: 'from PPE › Foot › Safety boots' },
  { path: 'FTW-SAS', name: 'Safety shoes', note: 'from PPE › Foot › Safety shoes' },
  { path: 'FTW-GUM', name: 'Gumboots', note: 'from PPE › Foot › Gumboots' },
  { path: 'FTW-DUT', name: 'Duty and tactical boots', note: '5.11, Altama, S.W.A.T. boots' },
  { path: 'FTW-WOS', name: 'Work and casual shoes', note: 'non-safety shoes, sneakers, boot covers' },
  { path: 'WRK-KNT', name: 'Hoodies, jumpers and fleece', note: '' },
  { path: 'UNI-TAC', name: 'Tactical and duty', note: 'New group under Uniforms' },
  { path: 'UNI-TAC-SHI', name: 'Tactical shirts and polos', note: '' },
  { path: 'UNI-TAC-PAN', name: 'Tactical pants and shorts', note: '' },
  { path: 'UNI-TAC-JAC', name: 'Tactical jackets', note: '' },
  { path: 'UNI-TAC-GEA', name: 'Duty gear', note: 'belts, holsters, pouches, plate carriers, bags' },
  { path: 'UNI-COR-KNI', name: 'Corporate knitwear', note: 'cardigans, jumpers' },
  { path: 'UNI-COR-JAC', name: 'Corporate jackets and coats', note: '' },
  { path: 'UNI-COR-DRE', name: 'Corporate dresses', note: '' },
  { path: 'UNI-SPT', name: 'Sport and teamwear', note: 'track pants, leggings, rugby' },
  { path: 'ACC-TIE', name: 'Ties and scarves', note: '' },
  { path: 'SRV-SUP', name: 'Printing supplies', note: 'Decide: sell these, or keep them off the website' },
];
/** Existing categories this review renames or moves. */
export const CATEGORY_CHANGES: { from: string; to: string; name: string }[] = [
  { from: 'WRK-SHT-TS', to: 'WRK-SHT-TS', name: 'T-shirts and singlets' },
  { from: 'PPE-FOT-SAB', to: 'FTW-SAB', name: 'Safety boots' },
  { from: 'PPE-FOT-SAS', to: 'FTW-SAS', name: 'Safety shoes' },
  { from: 'PPE-FOT-GUM', to: 'FTW-GUM', name: 'Gumboots' },
];

const TACTICAL = new Set(['5.11', '5.11 tactical', 'original s.w.at', 'original s.w.a.t.', 'altama', 'smith & wesson', 'magnum']);
const CORPORATE = new Set(['biz corporate', 'nnt', 'biz collection']);
const HOSPITALITY = new Set(['chef works', 'club chef', 'dnc']);

export type CategoryInput = { title: string; productType: string; vendor: string; currentPath: string | null };
export type CategorySuggestion = { path: string | null; confidence: Confidence; reason: string };

export function suggestCategory(p: CategoryInput): CategorySuggestion {
  const moved = CATEGORY_CHANGES.find((c) => c.from === p.currentPath && c.to !== c.from);
  if (p.currentPath) return moved ? { path: moved.to, confidence: 'high', reason: 'Footwear moves out of PPE' } : { path: p.currentPath, confidence: 'unchanged', reason: '' };

  const t = `${p.title} ${p.productType}`.toLowerCase();
  const v = p.vendor.trim().toLowerCase();
  const tac = TACTICAL.has(v) || /^(5\.11|original s\.?w\.?a\.?t|altama)\b/i.test(p.title), corp = CORPORATE.has(v) && v !== 'biz collection', biz = v === 'biz collection', hosp = HOSPITALITY.has(v);
  const has = (re: RegExp) => re.test(t);
  const r = (path: string, confidence: Confidence, reason: string): CategorySuggestion => ({ path, confidence, reason });

  // Not things the shop sells
  if (has(/^(clearance|test inventory)|catalogue \d{4}/)) return r('', 'low', 'not a product: archive it');
  // Clear item words first
  if (has(/embroidery - /)) return r('SRV-EMB', 'high', 'embroidery service');
  if (has(/cutaway|backing/)) return r('SRV-SUP', 'low', 'embroidery backing: printing supplies');
  if (has(/rope line|lanyard|karabiner|quickdraw|climbing/)) return r(has(/lanyard|rope/) ? 'PPE-FAL-LAN' : 'PPE-FAL-ANC', 'medium', 'fall protection');
  if (has(/traffic cone|\bcones?\b/)) return r('SAF-SGN-CON', 'high', 'cones');
  if (has(/welding blanket/)) return r('PPE-BOD-WCP', 'medium', 'welding protection');
  if (has(/ear defender/)) return r('PPE-EAR-EAA', 'high', 'earmuffs');
  if (has(/political uniform|seragam/)) return r('UNI-COR-SHB', 'low', 'custom uniform: check the category');
  if (has(/bodywarmer/)) return r('WRK-JKT-VES', 'high', 'vest');
  if (has(/neckerchief/)) return r('ACC-TIE', 'high', 'ties and scarves');
  if (has(/scrub|medical polo|healthwear/)) return r('UNI-HOS-SCR', 'high', 'scrubs');
  if (has(/\bchef|cook\b|neckers?\b/)) return r('UNI-HOS-CHW', 'high', 'chef wear');
  if (has(/apron/)) return r('UNI-HOS-APR', 'high', 'apron');
  if (has(/heat transfer|dtf|label|sticker(?!.*first aid)|\bbuttons?\b/)) return r('SRV-SUP', 'low', 'printing supplies: decide if these are sold');
  if (has(/first aid/)) return r(has(/sticker/) ? 'SAF-SGN-SAS' : 'SAF-FAD-KIT', 'medium', 'first aid');
  if (has(/gum ?boot/)) return r('FTW-GUM', 'high', 'gumboots');
  if (has(/boot cover|cover boot/)) return r('FTW-WOS', 'low', 'boot covers');
  if (has(/safety (boot|shoe)|steel (cap|toe)|safety toe|composite toe/)) return r(has(/shoe/) ? 'FTW-SAS' : 'FTW-SAB', 'high', 'safety footwear');
  if ((has(/\bboots?\b/) || (tac && has(/side.?zip|jungle|desert|a\.t\.a\.c|\bmid\b|ranger/))) && !has(/\bshorts?\b(?! sleeve)|\bpants?\b|shirt|jacket|polo/)) return r(tac ? 'FTW-DUT' : 'FTW-SAB', tac ? 'high' : 'low', tac ? 'duty boots by a tactical brand' : 'boots: check if safety rated');
  if (has(/\bshoes?\b|sneaker|runner|trainer|footwear/)) return r('FTW-WOS', 'medium', 'shoes');
  if (has(/plate carrier|holster|hardpoint|pouch|wallet|equipment|duty belt/)) return r('UNI-TAC-GEA', 'high', 'duty gear');
  if (has(/\bbelts?\b|buckle/)) return r(tac ? 'UNI-TAC-GEA' : 'ACC-BEL', tac ? 'medium' : 'high', 'belt');
  if (has(/\bbags?\b|backpack|duffel|\bpack\b/)) return r(tac ? 'UNI-TAC-GEA' : 'ACC-BAG', 'medium', 'bag');
  if (has(/\bsocks?\b/)) return r('ACC-SOC', 'high', 'socks');
  if (has(/\bbow tie|\bties?\b|scarf|scarves/) && !has(/tie down|cable tie/)) return r('ACC-TIE', 'high', 'ties and scarves');
  if (has(/hard hat/)) return r('PPE-HED-HAH', 'high', 'hard hat');
  if (has(/\bcaps?\b|\bhats?\b|beanie|boonie|visor|headwear/)) return r('ACC-CAH', 'high', 'headwear');
  if (has(/glove|hand protection/)) return r('PPE-HND-GPG', 'medium', 'gloves');
  if (has(/goggle/)) return r('PPE-EYE-GOG', 'high', 'goggles');
  if (has(/glasses|spectacle/)) return r('PPE-EYE-SAG', 'high', 'safety glasses');
  if (has(/earmuff/)) return r('PPE-EAR-EAA', 'high', 'earmuffs');
  if (has(/ear ?plug/)) return r('PPE-EAR-EAR', 'high', 'earplugs');
  if (has(/respirat|\bmask/)) return r('PPE-RSP-RER', 'medium', 'respiratory');
  if (has(/harness/)) return r('PPE-FAL-HAR', 'high', 'harness');
  if (hosp && has(/pant|vest|shirt|jacket|coat/)) return r('UNI-HOS-CHW', 'medium', 'hospitality brand');
  if (has(/coverall|overall|bib and brace|boiler ?suit|lab\/dust|dust coat|lab coat/)) return r('WRK-COV', has(/lab|dust/) ? 'low' : 'high', 'coveralls');
  if (has(/hi-?vis|hi vis/) && has(/\bvests?\b|safety vest/)) return r('PPE-BOD-HVV', 'high', 'hi-vis vest');
  if (has(/life vest/)) return r('PPE-BOD-HVV', 'low', 'life vest: no category fits');
  if (has(/rain|wet weather|waterproof|\bshell\b/) && has(/jacket|pant|trouser|coat|parka|shell/)) return r('WRK-JKT-RAI', 'high', 'rainwear');
  if (has(/hoodie|fleece|jumper|pullover|sweater|sweatshirt|cardigan|knit|zippie|\bcrew\b/)) return r(corp || has(/cardigan/) ? 'UNI-COR-KNI' : 'WRK-KNT', 'medium', corp ? 'knitwear by a corporate brand' : 'hoodie, jumper or fleece');
  if (has(/legging|track ?pant|sweat ?pant|jogger|rugby/)) return r('UNI-SPT', 'medium', 'sportswear');
  if (has(/\bdress(es)?\b/)) return r('UNI-COR-DRE', 'medium', 'dress');
  if (has(/overcoat|outerwear|car coat|trench/)) return r('UNI-COR-JAC', 'medium', 'corporate coat');
  if (has(/blazer|suit/)) return r('UNI-COR-BLA', 'medium', 'blazer or suit');
  if (has(/\bvests?\b|gilet|waistcoat/)) return r(tac ? 'UNI-TAC-GEA' : 'WRK-JKT-VES', 'medium', 'vest');
  if (has(/jacket|softshell|parka|bomber|\bcoat\b|jerkin/)) return r(tac ? 'UNI-TAC-JAC' : corp ? 'UNI-COR-JAC' : 'WRK-JKT-WOJ', tac || corp ? 'medium' : 'medium', tac ? 'jacket by a tactical brand' : corp ? 'jacket by a corporate brand' : 'work jacket');
  if (tac && has(/short sleeve|long sleeve/) && !has(/jacket/)) return r('UNI-TAC-SHI', 'medium', 'shirt by a tactical brand');
  if (has(/\bpolos?\b/)) return r(tac ? 'UNI-TAC-SHI' : 'WRK-SHT-POS', 'high', tac ? 'polo by a tactical brand' : 'polo');
  if (has(/\btees?\b|t-shirt|t-top|singlet/)) return r(tac ? 'UNI-TAC-SHI' : 'WRK-SHT-TS', 'high', 't-shirt or singlet');
  if (has(/blouse|shirt/)) return r(tac ? 'UNI-TAC-SHI' : corp || biz ? 'UNI-COR-SHB' : hosp ? 'UNI-HOS-CHW' : 'WRK-SHT-WOS', corp ? 'high' : 'medium', tac ? 'shirt by a tactical brand' : corp || biz ? 'shirt by a corporate brand' : 'work shirt');
  if (has(/\bshorts?\b(?! sleeve)/)) return r(tac ? 'UNI-TAC-PAN' : 'WRK-PNT-SHO', 'high', 'shorts');
  if (has(/skirt|trouser|\bpants?\b|chino|jeans/)) {
    if (tac) return r('UNI-TAC-PAN', 'high', 'pants by a tactical brand');
    if (corp || biz || has(/skirt/)) return r('UNI-COR-TRS', corp ? 'high' : 'medium', 'corporate pants or skirt');
    return r(has(/cargo/) ? 'WRK-PNT-CAP' : 'WRK-PNT-WOP', 'medium', 'work pants');
  }
  if (has(/\btops?\b/) && (corp || biz)) return r('UNI-COR-SHB', 'medium', 'top by a corporate brand');
  if (has(/epaulette|badge/)) return r('ACC-NAB', 'low', 'insignia: no category fits well');
  if (has(/knee pad|underpant|strap|cable tie|tie down|towel|flag|light|tape|puller|scale/)) return r(has(/tape/) ? 'SAF-SGN-TAP' : has(/light/) ? 'SAF-SGN-CON' : 'ACC-BAG', 'low', 'no category fits well');
  return { path: null, confidence: 'low', reason: 'no rule matched: choose by hand' };
}
