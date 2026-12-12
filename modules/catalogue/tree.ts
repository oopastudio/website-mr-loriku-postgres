// The category tree (spec section 2), as seed data. Version 2 (Han, 12 Dec 2026): eight categories of
// what the item is, each with one level of sub-categories, after 12 workwear/PPE stores and the Shopify and
// Google product taxonomies (exports/category-plan.csv has each one's Shopify and Google category).
// Industry, hi-vis and safety standard are filters, not categories. scripts/categories-v2.ts moved the
// version 1 tree (three levels, Workwear at the top) onto this one; `from` lists the old paths it replaced.
// Codes are fixed once used: an old code is reused only where it means the same thing.

export type TreeNode = { path: string; code: string; depth: number; nameEn: string; position: number; parentPath: string | null; collectionHandles: string[]; stockTracked: boolean; expiryRequired: boolean };
export type TreeDef = { path: string; name: string; from?: string[]; handles?: string[]; expiry?: boolean; untracked?: boolean };

export const TREE: TreeDef[] = [
  { path: 'CLO', name: 'Clothing' },
  { path: 'CLO-SHP', name: 'Shirts and polos', from: ['WRK-SHT-POS', 'WRK-SHT-WOS', 'UNI-COR-SHB'], handles: ['mens-workwear-polo', 'mens-workwear-shirt-long-sleves', 'blouse'] },
  { path: 'CLO-TSH', name: 'T-shirts and singlets', from: ['WRK-SHT-TS'], handles: ['mens-tees'] },
  { path: 'CLO-JAC', name: 'Jackets and coats', from: ['WRK-JKT-WOJ', 'UNI-COR-JAC'], handles: ['mens-jacket'] },
  { path: 'CLO-VES', name: 'Vests', from: ['WRK-JKT-VES'] },
  { path: 'CLO-RAI', name: 'Rainwear', from: ['WRK-JKT-RAI'] },
  { path: 'CLO-KNT', name: 'Hoodies and knitwear', from: ['WRK-KNT', 'UNI-COR-KNI'] },
  { path: 'CLO-PAN', name: 'Pants', from: ['WRK-PNT-WOP', 'WRK-PNT-CAP', 'UNI-COR-TRS'], handles: ['workwear-pants-mens', 'corporate-pants'] },
  { path: 'CLO-SHO', name: 'Shorts', from: ['WRK-PNT-SHO'], handles: ['mens-short-pants'] },
  { path: 'CLO-COV', name: 'Coveralls and overalls', from: ['WRK-COV'], handles: ['coveralls'] },
  { path: 'CLO-DRE', name: 'Dresses and skirts', from: ['UNI-COR-DRE'] },
  { path: 'CLO-BLA', name: 'Blazers and suits', from: ['UNI-COR-BLA'], handles: ['mens-blazer'] },
  { path: 'UNI', name: 'Uniforms' },
  { path: 'UNI-CHF', name: 'Chefwear', from: ['UNI-HOS-CHW'], handles: ['chefs-uniform'] },
  { path: 'UNI-APR', name: 'Aprons', from: ['UNI-HOS-APR'], handles: ['apron'] },
  { path: 'UNI-SCR', name: 'Scrubs and healthcare', from: ['UNI-HOS-SCR'], handles: ['medical-uniforms'] },
  { path: 'UNI-SCH', name: 'School', from: ['UNI-SCH-DRE', 'UNI-SCH-PAS', 'UNI-SCH-SHB', 'UNI-SCH-SPO'], handles: ['school-uniforms', 'dress', 'sportwear'] },
  { path: 'UNI-SEC', name: 'Security and tactical', from: ['UNI-SEC-SHI', 'UNI-SEC-PAN', 'UNI-SEC-JAC', 'UNI-TAC-SHI', 'UNI-TAC-PAN', 'UNI-TAC-JAC'], handles: ['mens-tactical-shirts', 'tactical-pants', 'outerwear'] },
  { path: 'UNI-SPT', name: 'Sport and teamwear' },
  { path: 'FTW', name: 'Footwear' },
  { path: 'FTW-SAB', name: 'Safety boots', from: ['PPE-FOT-SAB'], handles: ['work-boots'] },
  { path: 'FTW-SAS', name: 'Safety shoes and trainers', from: ['PPE-FOT-SAS'] },
  { path: 'FTW-DUT', name: 'Duty and tactical boots' },
  { path: 'FTW-WOS', name: 'Work and casual shoes' },
  { path: 'FTW-GUM', name: 'Gumboots', from: ['PPE-FOT-GUM'] },
  { path: 'PPE', name: 'PPE' },
  { path: 'PPE-HED', name: 'Head protection', from: ['PPE-HED-HAH', 'PPE-HED-BUC', 'PPE-HED-HHA'], handles: ['safety-helmet'], expiry: true },
  { path: 'PPE-EYE', name: 'Eye and face protection', from: ['PPE-EYE-SAG', 'PPE-EYE-GOG', 'PPE-EYE-FAS', 'PPE-EYE-WEH'], handles: ['safety-glasses'] },
  { path: 'PPE-EAR', name: 'Hearing protection', from: ['PPE-EAR-EAA', 'PPE-EAR-EAR'], handles: ['ear-muff'] },
  { path: 'PPE-RSP', name: 'Respiratory protection', from: ['PPE-RSP-RER', 'PPE-RSP-DIM', 'PPE-RSP-FIC'], handles: ['mask'], expiry: true },
  { path: 'PPE-HND', name: 'Gloves', from: ['PPE-HND-GPG', 'PPE-HND-CRG', 'PPE-HND-CHG', 'PPE-HND-ELG', 'PPE-HND-DIG'], handles: ['safety-gloves'] },
  { path: 'PPE-FAL', name: 'Height safety', from: ['PPE-FAL-HAR', 'PPE-FAL-LAN', 'PPE-FAL-ANC'], handles: ['safety-harness'] },
  { path: 'PPE-HVS', name: 'Hi-vis', from: ['PPE-BOD-HVV'], handles: ['hi-vist-vest'] },
  { path: 'PPE-BOD', name: 'Protective clothing', from: ['PPE-BOD-DIC', 'PPE-BOD-WCP'] },
  { path: 'PPE-WAT', name: 'Water safety' },
  { path: 'FAD', name: 'First aid' },
  { path: 'FAD-KIT', name: 'First aid kits and refills', from: ['SAF-FAD-KIT', 'SAF-FAD-REF'], handles: ['mediq'], expiry: true },
  { path: 'FAD-AED', name: 'Defibrillators and pads', expiry: true },
  { path: 'SAF', name: 'Workplace safety' },
  { path: 'SAF-SGN', name: 'Signs and stickers', from: ['SAF-SGN-SAS'] },
  { path: 'SAF-TRF', name: 'Traffic and barriers', from: ['SAF-SGN-CON'] },
  { path: 'SAF-TAP', name: 'Safety tape', from: ['SAF-SGN-TAP'] },
  { path: 'SAF-FIR', name: 'Fire and spill', from: ['SAF-FIR-EXT', 'SAF-FIR-FIB', 'SAF-FIR-SPK'], expiry: true },
  { path: 'ACC', name: 'Accessories' },
  { path: 'ACC-CAH', name: 'Caps and hats', handles: ['smart-casual-hats'] },
  { path: 'ACC-BEL', name: 'Belts and duty gear', from: ['UNI-TAC-GEA'], handles: ['corporate-belts'] },
  { path: 'ACC-SOC', name: 'Socks', handles: ['socks'] },
  { path: 'ACC-TIE', name: 'Ties and scarves' },
  { path: 'ACC-NAB', name: 'Badges and epaulettes' },
  { path: 'ACC-BAG', name: 'Bags', handles: ['tactical-bags'] },
  { path: 'ACC-FLG', name: 'Flags' },
  { path: 'SRV', name: 'Services', untracked: true },
  { path: 'SRV-EMB', name: 'Embroidery and printing', from: ['SRV-UDS'], untracked: true },
  { path: 'SRV-SUP', name: 'Printing supplies' }, // supplies are goods, so stock-tracked unlike the services
];

export function categoryTree(): TreeNode[] {
  const pos = new Map<string | null, number>();
  return TREE.map((d) => {
    const parentPath = d.path.includes('-') ? d.path.split('-').slice(0, -1).join('-') : null;
    const position = pos.get(parentPath) ?? 0;
    pos.set(parentPath, position + 1);
    return { path: d.path, code: d.path.split('-').at(-1)!, depth: d.path.split('-').length, nameEn: d.name, position, parentPath, collectionHandles: d.handles ?? [], stockTracked: !d.untracked, expiryRequired: !!d.expiry };
  });
}

type Val = { code: string; en: string };
const v = (...xs: string[]): Val[] => xs.map((x) => ({ code: x.toLowerCase().replace(/[^a-z0-9]+/g, '_'), en: x }));

export const ATTRIBUTES: { code: string; nameEn: string; type: 'list' | 'text' | 'boolean'; values?: Val[]; variantAxis: boolean; categories: string[] }[] = [
  { code: 'size', nameEn: 'Size', type: 'list', variantAxis: true, categories: ['CLO', 'UNI', 'FTW', 'PPE-HND', 'PPE-BOD', 'PPE-HVS', 'ACC'],
    values: v('XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', 'W28', 'W30', 'W32', 'W34', 'W36', 'W38', 'W40', 'K4', 'K6', 'K8', 'K10', 'K12', 'K14', 'K16', 'EU38', 'EU39', 'EU40', 'EU41', 'EU42', 'EU43', 'EU44', 'EU45', 'EU46', 'EU47', 'OS') },
  { code: 'colour', nameEn: 'Colour', type: 'list', variantAxis: true, categories: ['CLO', 'UNI', 'FTW', 'PPE', 'ACC'],
    values: [['BLK', 'Black'], ['WHT', 'White'], ['NVY', 'Navy'], ['GRY', 'Grey'], ['ORG', 'Hi-vis orange'], ['YEL', 'Hi-vis yellow'], ['RED', 'Red'], ['BLU', 'Blue'], ['GRN', 'Green'], ['KHK', 'Khaki']].map(([code, en]) => ({ code, en })) },
  { code: 'fit', nameEn: 'Fit', type: 'list', variantAxis: true, categories: ['CLO', 'UNI'], values: v('Men', 'Women', 'Unisex', 'Kids') },
  { code: 'brand', nameEn: 'Brand', type: 'text', variantAxis: false, categories: ['CLO', 'UNI', 'FTW', 'PPE', 'FAD', 'SAF', 'ACC'] },
  { code: 'material', nameEn: 'Material', type: 'list', variantAxis: false, categories: ['CLO', 'UNI', 'PPE-HND'], values: v('Cotton', 'Poly-cotton', 'Polyester', 'Nitrile', 'Leather', 'Latex', 'PVC') },
  { code: 'safety_standard', nameEn: 'Safety standard', type: 'text', variantAxis: false, categories: ['PPE'] },
  { code: 'protection_rating', nameEn: 'Protection rating', type: 'text', variantAxis: false, categories: ['PPE'] },
  { code: 'hi_vis', nameEn: 'Hi-vis', type: 'list', variantAxis: false, categories: ['CLO', 'PPE-BOD', 'PPE-HVS'], values: v('No', 'Class D', 'Class N', 'Class D/N') },
  { code: 'customisable', nameEn: 'Customisable', type: 'list', variantAxis: false, categories: ['CLO', 'UNI', 'ACC'], values: v('Embroidery', 'Printing', 'None') },
  { code: 'pack_size', nameEn: 'Pack size', type: 'list', variantAxis: true, categories: ['PPE-RSP', 'PPE-EAR', 'PPE-HND', 'FAD'], values: v('Single', 'Box of 10', 'Box of 50', 'Box of 100', 'Carton') },
];
