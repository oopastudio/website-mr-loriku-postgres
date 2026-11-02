// Applies the catalogue clean-up rules (modules/catalogue/naming.ts) to the database: brand spellings, titles in
// the one format, the new categories, footwear out of PPE, a category for every product, and the three
// non-products archived. Everything runs in one transaction, and every change is written to the audit log with
// its old value, which is what the undo reads.
//
//   npm run db:backup [-- staging]                     first, always
//   npm run catalogue:apply -- [staging] --dry-run     counts and a CSV of what would change, writes nothing
//   npm run catalogue:apply -- [staging]               applies; prints the batch name
//   npm run catalogue:apply -- [staging] --undo <batch>  puts back every value the batch changed
//
// The undo restores a product only where the value is still what the batch set, so later edits by staff are kept
// (and listed). Re-importing from Shopify (npm run db:import) replaces the catalogue and loses this clean-up.
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { cleanBrand, cleanColour, cleanTitle, CATEGORY_CHANGES, NEW_CATEGORIES, suggestCategory, withItemType } from '../modules/catalogue/naming';

config({ path: '.env.local', quiet: true });
const args = process.argv.slice(2);
const staging = args.includes('staging');
const dryRun = args.includes('--dry-run');
const undo = args.includes('--undo') ? args[args.indexOf('--undo') + 1] : null;
const url = staging ? process.env.STAGING_MIGRATION_DATABASE_URL : process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error(`${staging ? 'STAGING_' : ''}MIGRATION_DATABASE_URL is not set`);
const ORG = Number(process.env.ORGANISATION_ID ?? 1);

type Product = { id: string; title: string; vendor: string; product_type: string; status: string; category_id: string | null; path: string | null };
type Values = { title: string; vendor: string; categoryId: string | null; status: string };
type Cat = { id: string; parent_id: string | null; path: string; name_en: string; active: boolean; stock_tracked: boolean; expiry_required: boolean; position: number };

const csv = (rows: (string | null)[][]) => '﻿' + rows.map((r) => r.map((c) => { const s = c ?? ''; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

async function apply(sql: postgres.Sql) {
  const batch = `cleanup-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 18)}`; // to the millisecond
  const report: string[][] = [];
  await sql.begin(async (tx) => {
    const audit = (action: string, entityType: string, entityId: string | null, before: unknown, after: unknown) =>
      tx`insert into audit_events (organisation_id, action, entity_type, entity_id, before, after) values (${ORG}, ${action}, ${entityType}, ${entityId}, ${before === null ? null : tx.json(before as never)}, ${tx.json(after as never)})`;
    const cats = new Map((await tx<Cat[]>`select id::text, parent_id::text, path, name_en, active, stock_tracked, expiry_required, position from categories where organisation_id = ${ORG}`).map((c) => [c.path, c]));

    // 1. New categories, parents first (NEW_CATEGORIES lists them in that order)
    const created: string[] = [];
    for (const n of NEW_CATEGORIES) {
      if (cats.has(n.path)) continue;
      const parts = n.path.split('-');
      const parent = parts.length > 1 ? cats.get(parts.slice(0, -1).join('-')) : undefined;
      if (parts.length > 1 && !parent) throw new Error(`Parent of ${n.path} is missing`);
      const siblings = [...cats.values()].filter((c) => c.parent_id === (parent?.id ?? null));
      const tracked = n.path === 'SRV-SUP' ? true : parent?.stock_tracked ?? true; // supplies are goods, unlike the other services
      const [row] = await tx<Cat[]>`insert into categories (organisation_id, parent_id, code, path, depth, name_en, name_tet, position, stock_tracked, expiry_required)
        values (${ORG}, ${parent?.id ?? null}, ${parts.at(-1)!}, ${n.path}, ${parts.length}, ${n.name}, ${n.name}, ${Math.max(-1, ...siblings.map((s) => s.position)) + 1}, ${tracked}, ${parent?.expiry_required ?? false})
        returning id::text, parent_id::text, path, name_en, active, stock_tracked, expiry_required, position`;
      cats.set(n.path, row);
      created.push(row.id);
    }
    // 2. Renames, and the categories products move out of (closed, not deleted: codes are fixed once used)
    const renamed: { id: string; name: string }[] = [], closed: string[] = [];
    for (const c of CATEGORY_CHANGES) {
      const from = cats.get(c.from);
      if (!from) continue;
      if (c.from === c.to && from.name_en !== c.name) {
        await tx`update categories set name_en = ${c.name}, name_tet = ${c.name} where id = ${from.id}`;
        renamed.push({ id: from.id, name: from.name_en });
      }
      if (c.from !== c.to && from.active) { await tx`update categories set active = false where id = ${from.id}`; closed.push(from.id); }
    }
    for (const parentPath of new Set(CATEGORY_CHANGES.filter((c) => c.from !== c.to).map((c) => c.from.split('-').slice(0, -1).join('-')))) {
      const parent = cats.get(parentPath);
      const [open] = await tx`select 1 from categories where parent_id = ${parent?.id ?? null} and active`;
      if (parent?.active && !open) { await tx`update categories set active = false where id = ${parent.id}`; closed.push(parent.id); }
    }
    await audit('catalogue.cleanup_batch', 'batch', batch, null, { created, renamed, closed });

    // 3. Products
    const products = await tx<Product[]>`select p.id::text, p.title, p.vendor, p.product_type, p.status, p.category_id::text, c.path
      from products p left join categories c on c.id = p.category_id where p.organisation_id = ${ORG} order by p.id`;
    const colours = new Set((await tx<{ c: string }[]>`select distinct lower(trim(split_part(title, ' / ', 1))) as c from variants where title like '% / %'`).map((r) => r.c));
    const onlyColour = new Map((await tx<{ id: string; c: string }[]>`select o.product_id::text as id, o.values->>0 as c from product_options o where o.name in ('Color', 'Colour') and jsonb_array_length(o.values) = 1`).map((r) => [r.id, r.c]));
    const plan = products.map((p) => {
      const cat = suggestCategory({ title: p.title, productType: p.product_type, vendor: p.vendor, currentPath: p.path });
      const archive = cat.path === '';
      const path = archive ? p.path : cat.path ?? p.path;
      const t = cleanTitle(p.title, { colours });
      const colourRemoved = t.changes.includes('colour removed (it is a variant)') ? p.title.match(/\s+[-–]\s+([A-Za-z /]+)$/)?.[1].trim() : undefined;
      return { p, path, archive, brand: cleanBrand(p.vendor).brand, title: archive ? p.title : withItemType(t.title, path), colourRemoved };
    });
    // Separate products for one item in different colours keep the colour until they are merged as variants
    const groups = new Map<string, typeof plan>();
    for (const x of plan) { const k = `${x.brand}|${x.title}`.toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), x]); }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      for (const x of g) { const c = x.colourRemoved ?? onlyColour.get(x.p.id); if (c) x.title = `${x.title} - ${cleanColour(c)}`; }
    }

    let changed = 0;
    for (const x of plan) {
      const before: Values = { title: x.p.title, vendor: x.p.vendor, categoryId: x.p.category_id, status: x.p.status };
      const after: Values = { title: x.title, vendor: x.brand, categoryId: x.path ? cats.get(x.path)!.id : x.p.category_id, status: x.archive ? 'archived' : x.p.status };
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      await tx`update products set title = ${after.title}, vendor = ${after.vendor}, category_id = ${after.categoryId}, status = ${after.status}, updated_at = now() where id = ${x.p.id}`;
      // Services aren't stock-tracked; the undo flips back exactly the variants this changed
      let flipped: string[] = [];
      if (after.categoryId !== before.categoryId) {
        const tracked = cats.get(x.path!)!.stock_tracked;
        flipped = (await tx<{ id: string }[]>`update stock_items si set tracked = ${tracked} from variants v
          where v.id = si.variant_id and v.product_id = ${x.p.id} and si.tracked <> ${tracked} returning si.variant_id::text as id`).map((r) => r.id);
      }
      await audit('catalogue.cleanup', 'product', x.p.id, { ...before, flipped }, { ...after, batch });
      report.push([x.p.id, before.title, after.title === before.title ? '' : after.title, before.vendor, after.vendor === before.vendor ? '' : after.vendor, x.p.path ?? '', x.path !== x.p.path ? x.path ?? '' : '', after.status !== before.status ? after.status : '']);
      changed++;
    }
    const dupes = [...groups.values()].filter((g) => g.length > 1 && new Set(g.map((x) => x.title.toLowerCase())).size < g.length).length;
    console.log(`${batch}: ${created.length} categories added, ${renamed.length} renamed, ${closed.length} closed; ${changed} of ${products.length} products changed`);
    console.log(`Titles changed: ${report.filter((r) => r[2]).length} · brands: ${report.filter((r) => r[4]).length} · categories: ${report.filter((r) => r[6]).length} · archived: ${report.filter((r) => r[7]).length} · uncategorised left: ${plan.filter((x) => !x.path && !x.archive).length} · same-title groups left: ${dupes}`);
    if (dryRun || (!changed && !created.length && !renamed.length && !closed.length)) throw new DryRun(); // nothing to record
  }).catch((e) => { if (!(e instanceof DryRun)) throw e; console.log(dryRun ? 'Dry run: nothing written.' : 'Nothing to change.'); });
  if (!dryRun && !report.length) return;

  const dir = path.join(process.cwd(), 'exports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${dryRun ? 'dry-run-' : ''}${batch}.csv`);
  fs.writeFileSync(file, csv([['Product ID', 'Title before', 'Title after', 'Brand before', 'Brand after', 'Category before', 'Category after', 'Status after'], ...report]));
  console.log(`List of changes: ${path.relative(process.cwd(), file)}`);
}

class DryRun extends Error {}

async function revert(sql: postgres.Sql, batch: string) {
  await sql.begin(async (tx) => {
    // Runs before batch names had milliseconds could share one: their category changes are added together
    const heads = await tx<{ after: { created: string[]; renamed: { id: string; name: string }[]; closed: string[] } }[]>`
      select after from audit_events where action = 'catalogue.cleanup_batch' and entity_id = ${batch} order by id`;
    if (!heads.length) throw new Error(`No clean-up batch called ${batch}`);
    const head = { after: { created: heads.flatMap((h) => h.after.created), renamed: heads.flatMap((h) => h.after.renamed), closed: heads.flatMap((h) => h.after.closed) } };
    const [done] = await tx`select 1 from audit_events where action = 'catalogue.cleanup_undo' and entity_id = ${batch}`;
    if (done) throw new Error(`${batch} has already been undone`);
    const rows = await tx<{ entity_id: string; before: Values; after: Values }[]>`select entity_id, before, after from audit_events where action = 'catalogue.cleanup' and after->>'batch' = ${batch}`;
    const kept: string[] = [];
    for (const r of rows) {
      const [now] = await tx<Values[]>`select title, vendor, category_id::text as "categoryId", status from products where id = ${r.entity_id}`;
      if (!now) continue;
      const keys = ['title', 'vendor', 'categoryId', 'status'] as const;
      const back = Object.fromEntries(keys.map((k) => [k, now[k] === r.after[k] ? r.before[k] : now[k]])) as Values;
      if (keys.some((k) => now[k] !== r.after[k])) kept.push(r.entity_id);
      await tx`update products set title = ${back.title}, vendor = ${back.vendor}, category_id = ${back.categoryId}, status = ${back.status}, updated_at = now() where id = ${r.entity_id}`;
      const flipped = (r.before as Values & { flipped?: string[] }).flipped ?? [];
      if (flipped.length && back.categoryId === r.before.categoryId) await tx`update stock_items set tracked = not tracked where variant_id in ${tx(flipped)}`;
    }
    for (const r of head.after.renamed) await tx`update categories set name_en = ${r.name}, name_tet = ${r.name} where id = ${r.id}`;
    if (head.after.closed.length) await tx`update categories set active = true where id in ${tx(head.after.closed)}`;
    // Children before parents; a category something now uses stays, closed
    for (const id of [...head.after.created].reverse()) {
      const [used] = await tx`select 1 from products where category_id = ${id} union all select 1 from categories where parent_id = ${id} limit 1`;
      if (used) await tx`update categories set active = false where id = ${id}`;
      else await tx`delete from categories where id = ${id}`;
    }
    await tx`insert into audit_events (organisation_id, action, entity_type, entity_id, after) values (${ORG}, 'catalogue.cleanup_undo', 'batch', ${batch}, ${tx.json({ products: rows.length, kept })})`;
    console.log(`Undid ${batch}: ${rows.length} products put back${kept.length ? `; ${kept.length} kept later edits (${kept.slice(0, 10).join(', ')}${kept.length > 10 ? '…' : ''})` : ''}`);
  });
}

async function main() {
  const sql = postgres(url!, { max: 1, onnotice: () => {} });
  try {
    if (undo) await revert(sql, undo);
    else await apply(sql);
  } finally {
    await sql.end();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
