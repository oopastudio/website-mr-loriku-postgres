// The category tree and attribute definitions from spec section 2, as seed data. The tree is read from
// the storefront's own catalogue list (components/layout/catalogue.ts), so the menu and the back office
// agree. Codes the spec doesn't give are derived from the name once and then fixed in the database.
// Tetun names start equal to the English ones and are flagged for translation (NOTES.md).

import { catalogue } from '@/components/layout/catalogue';

export type TreeNode = { path: string; code: string; depth: number; nameEn: string; nameTet: string; position: number; parentPath: string | null; collectionHandles: string[]; stockTracked: boolean; expiryRequired: boolean };

// Categories whose items expire, so every lot needs an expiry date (spec section 12)
const EXPIRY = new Set(['PPE-RSP', 'SAF-FAD', 'SAF-FIR', 'PPE-HED']);

function codeFor(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter((w) => w && !['AND', 'OF', 'THE'].includes(w));
  const base = words.length >= 3 ? words.slice(0, 3).map((w) => w[0]).join('') : words.length === 2 ? words[0].slice(0, 2) + words[1][0] : (words[0] ?? 'GEN').slice(0, 3).padEnd(3, 'X');
  let code = base;
  for (let i = 0; taken.has(code); i++) code = base.slice(0, 2) + String.fromCharCode(65 + i);
  taken.add(code);
  return code;
}

const handleOf = (link: string) => link.match(/^\/collections\/([^/?#]+)/)?.[1] ?? null;

export function categoryTree(): TreeNode[] {
  const out: TreeNode[] = [];
  const topCodes = new Set<string>();
  catalogue().tops.forEach((top, i) => {
    const topCode = top.code || codeFor(top.title, topCodes);
    topCodes.add(topCode);
    const srv = topCode === 'SRV';
    out.push({ path: topCode, code: topCode, depth: 1, nameEn: top.title, nameTet: top.title, position: i, parentPath: null, collectionHandles: [], stockTracked: !srv, expiryRequired: false });
    const groupCodes = new Set<string>();
    top.groups.forEach((g, j) => {
      const gCode = g.code || codeFor(g.title, groupCodes);
      groupCodes.add(gCode);
      const gPath = `${topCode}-${gCode}`;
      const own = handleOf(g.link);
      out.push({ path: gPath, code: gCode, depth: 2, nameEn: g.title, nameTet: g.title, position: j, parentPath: topCode, collectionHandles: g.links.length ? [] : own ? [own] : [], stockTracked: !srv, expiryRequired: EXPIRY.has(gPath) });
      const leafCodes = new Set<string>();
      g.links.forEach((l, k) => {
        const lCode = codeFor(l.title, leafCodes);
        const h = handleOf(l.link);
        out.push({ path: `${gPath}-${lCode}`, code: lCode, depth: 3, nameEn: l.title, nameTet: l.title, position: k, parentPath: gPath, collectionHandles: h ? [h] : [], stockTracked: !srv, expiryRequired: EXPIRY.has(gPath) });
      });
    });
  });
  return out;
}

type Val = { code: string; en: string; tet: string };
const v = (...xs: string[]): Val[] => xs.map((x) => ({ code: x.toLowerCase().replace(/[^a-z0-9]+/g, '_'), en: x, tet: x }));

export const ATTRIBUTES: { code: string; nameEn: string; nameTet: string; type: 'list' | 'text' | 'boolean'; values?: Val[]; variantAxis: boolean; categories: string[] }[] = [
  { code: 'size', nameEn: 'Size', nameTet: 'Medida', type: 'list', variantAxis: true, categories: ['WRK', 'UNI', 'PPE-HND', 'PPE-FOT', 'PPE-BOD', 'ACC'],
    values: v('XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'W28', 'W30', 'W32', 'W34', 'W36', 'W38', 'W40', 'K4', 'K6', 'K8', 'K10', 'K12', 'K14', 'K16', 'EU38', 'EU39', 'EU40', 'EU41', 'EU42', 'EU43', 'EU44', 'EU45', 'EU46', 'EU47', 'OS') },
  { code: 'colour', nameEn: 'Colour', nameTet: 'Kór', type: 'list', variantAxis: true, categories: ['WRK', 'UNI', 'PPE', 'ACC'],
    values: [['BLK', 'Black', 'Metan'], ['WHT', 'White', 'Mutin'], ['NVY', 'Navy', 'Azúl-marina'], ['GRY', 'Grey', 'Sinzentu'], ['ORG', 'Hi-vis orange', 'Laranja hi-vis'], ['YEL', 'Hi-vis yellow', 'Kinur hi-vis'], ['RED', 'Red', 'Mean'], ['BLU', 'Blue', 'Azúl'], ['GRN', 'Green', 'Matak'], ['KHK', 'Khaki', 'Kaki']].map(([code, en, tet]) => ({ code, en, tet })) },
  { code: 'fit', nameEn: 'Fit', nameTet: 'Modelu', type: 'list', variantAxis: true, categories: ['WRK', 'UNI'], values: v('Men', 'Women', 'Unisex', 'Kids') },
  { code: 'brand', nameEn: 'Brand', nameTet: 'Marka', type: 'text', variantAxis: false, categories: ['WRK', 'UNI', 'PPE', 'SAF', 'ACC'] },
  { code: 'material', nameEn: 'Material', nameTet: 'Materiál', type: 'list', variantAxis: false, categories: ['WRK', 'UNI', 'PPE-HND'], values: v('Cotton', 'Poly-cotton', 'Polyester', 'Nitrile', 'Leather', 'Latex', 'PVC') },
  { code: 'safety_standard', nameEn: 'Safety standard', nameTet: 'Padraun seguransa', type: 'text', variantAxis: false, categories: ['PPE'] },
  { code: 'protection_rating', nameEn: 'Protection rating', nameTet: 'Nivel protesaun', type: 'text', variantAxis: false, categories: ['PPE'] },
  { code: 'hi_vis', nameEn: 'Hi-vis', nameTet: 'Hi-vis', type: 'list', variantAxis: false, categories: ['WRK', 'PPE-BOD'], values: v('No', 'Class D', 'Class N', 'Class D/N') },
  { code: 'customisable', nameEn: 'Customisable', nameTet: 'Bele personaliza', type: 'list', variantAxis: false, categories: ['WRK', 'UNI', 'ACC'], values: v('Embroidery', 'Printing', 'None') },
  { code: 'pack_size', nameEn: 'Pack size', nameTet: 'Tamañu pakote', type: 'list', variantAxis: true, categories: ['PPE-RSP', 'PPE-EAR', 'PPE-HND', 'SAF-FAD'], values: v('Single', 'Box of 10', 'Box of 50', 'Box of 100', 'Carton') },
];
