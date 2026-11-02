// Builds the catalogue review sheet: for every product, the current and suggested title, brand and category
// (rules in modules/catalogue/naming.ts), with how sure the rule is. Reads only; changes nothing.
//
//   npm run catalogue:review            -> exports/catalogue-review-<date>.csv and catalogue-categories-<date>.csv
//   npm run catalogue:review -- staging -> from the staging database
//
// The CSVs open in Excel or Google Sheets (UTF-8 with a byte-order mark). Once reviewed, the approved rows
// are applied by a migration (with a backup and a down path), not by this script.
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { cleanBrand, cleanTitle, NEW_CATEGORIES, CATEGORY_CHANGES, suggestCategory, type Confidence } from '../modules/catalogue/naming';

config({ path: '.env.local', quiet: true });
const staging = process.argv.includes('staging');
const url = staging ? process.env.STAGING_MIGRATION_DATABASE_URL : process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error(`${staging ? 'STAGING_' : ''}MIGRATION_DATABASE_URL is not set`);

type Row = { id: string; handle: string; title: string; vendor: string; product_type: string; status: string; path: string | null; category: string | null; variants: number };
const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2, unchanged: 3 };
const STATUS = ['Needs attention', 'Check', 'Looks fine', 'No change'];

const csv = (rows: (string | number | null | undefined)[][]) =>
  '﻿' + rows.map((r) => r.map((c) => { const s = c == null ? '' : String(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

async function main() {
  const sql = postgres(url!, { max: 1 });
  try {
    const products = await sql<Row[]>`
      select p.id::text, p.handle, p.title, p.vendor, p.product_type, p.status, c.path, c.name_en as category, (select count(*)::int from variants v where v.product_id = p.id) as variants
      from products p left join categories c on c.id = p.category_id order by p.title`;
    const colours = new Set((await sql<{ c: string }[]>`select distinct lower(trim(split_part(title, ' / ', 1))) as c from variants where title like '% / %'`).map((r) => r.c));
    const names = new Map((await sql<{ path: string; name: string }[]>`select path, name_en as name from categories`).map((r) => [r.path, r.name]));
    for (const c of NEW_CATEGORIES) names.set(c.path, c.name);
    for (const c of CATEGORY_CHANGES) names.set(c.to, c.name);
    const isNew = new Set(NEW_CATEGORIES.map((c) => c.path));

    const out = products.map((p) => {
      const brand = cleanBrand(p.vendor);
      const title = cleanTitle(p.title, { colours });
      const cat = suggestCategory({ title: p.title, productType: p.product_type, vendor: p.vendor, currentPath: p.path });
      return { p, brand, title, cat };
    });
    // Two products of one brand that would end up with the same title need a closer look
    const seen = new Map<string, string[]>();
    for (const o of out) { const k = `${o.brand.brand.toLowerCase()}|${o.title.title.toLowerCase()}`; seen.set(k, [...(seen.get(k) ?? []), o.p.id]); }

    const rows = out.map(({ p, brand, title, cat }) => {
      const twins = (seen.get(`${brand.brand.toLowerCase()}|${title.title.toLowerCase()}`) ?? []).filter((id) => id !== p.id);
      const titleConf: Confidence = twins.length ? 'low' : title.confidence;
      const titleNote = [title.note, twins.length ? `Same title as product ${twins.join(', ')}: if it is the same item in another colour, merge them as variants; if not, add what makes it different` : ''].filter(Boolean).join('; ');
      const brandConf: Confidence = brand.note ? 'low' : brand.brand !== p.vendor ? 'high' : 'unchanged';
      const worst = Math.min(RANK[titleConf], RANK[cat.confidence], RANK[brandConf]);
      return {
        worst,
        cells: [
          STATUS[worst], p.id, `/products/${p.handle}`, p.status,
          p.vendor, brand.brand === p.vendor ? '' : brand.brand, brand.note ?? '',
          p.title, title.title === p.title ? '' : title.title, titleConf, title.changes.join('; '), titleNote, title.gender ?? '',
          p.path ? `${p.path} ${p.category}` : '', cat.path && cat.path !== p.path ? `${cat.path} ${names.get(cat.path) ?? ''}` : cat.path === '' ? 'Archive' : '', cat.path && isNew.has(cat.path) ? 'yes' : '', cat.confidence, cat.reason,
          p.product_type, p.variants, '', '',
        ],
      };
    }).sort((a, b) => a.worst - b.worst || String(a.cells[7]).localeCompare(String(b.cells[7])));

    const header = ['Status', 'Product ID', 'Web address (stays the same)', 'Shopify status', 'Brand now', 'Brand suggested', 'Brand note', 'Title now', 'Title suggested', 'Title confidence', 'What changed', 'Title note', 'Gender', 'Category now', 'Category suggested', 'New category?', 'Category confidence', 'Why this category', 'Shopify type', 'Variants', 'Approve (yes / no)', 'Your correction'];
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date()); // YYYY-MM-DD in Dili
    const dir = path.join(process.cwd(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `catalogue-review-${day}.csv`);
    fs.writeFileSync(file, csv([header, ...rows.map((r) => r.cells)]));

    const used = new Map<string, number>();
    for (const o of out) if (o.cat.path && o.cat.path !== o.p.path) used.set(o.cat.path, (used.get(o.cat.path) ?? 0) + 1);
    const catFile = path.join(dir, `catalogue-categories-${day}.csv`);
    fs.writeFileSync(catFile, csv([
      ['Change', 'Code', 'Name', 'Products moving in', 'Note'],
      ...NEW_CATEGORIES.map((c) => ['New', c.path, c.name, used.get(c.path) ?? 0, c.note]),
      ...CATEGORY_CHANGES.map((c) => [c.from === c.to ? 'Rename' : 'Move', c.from === c.to ? c.from : `${c.from} → ${c.to}`, c.name, used.get(c.to) ?? 0, '']),
    ]));

    const count = (i: number) => rows.filter((r) => r.worst === i).length;
    console.log(`${rows.length} products → ${path.relative(process.cwd(), file)}`);
    console.log(STATUS.map((s, i) => `${s}: ${count(i)}`).join(' · '));
    console.log(`Titles changed: ${out.filter((o) => o.title.title !== o.p.title).length} · brands changed: ${out.filter((o) => o.brand.brand !== o.p.vendor).length} · categories suggested: ${out.filter((o) => !o.p.path && o.cat.path).length} of ${out.filter((o) => !o.p.path).length} without one`);
  } finally {
    await sql.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
