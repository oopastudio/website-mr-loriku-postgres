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
import { sql, type SQL } from 'drizzle-orm';
import { connect, rowsOf } from './db';
import { cleanBrand, cleanColour, cleanTitle, CATEGORY_CHANGES, NEW_CATEGORIES, suggestCategory, withItemType } from '../modules/catalogue/naming';

config({ path: '.env.local', quiet: true });
const args = process.argv.slice(2);
const staging = args.includes('staging');
const dryRun = args.includes('--dry-run');
const undo = args.includes('--undo') ? args[args.indexOf('--undo') + 1] : null;
const ORG = Number(process.env.ORGANISATION_ID ?? 1);

type Product = { id: string; title: string; vendor: string; product_type: string; status: string; category_id: string | null; path: string | null };
type Values = { title: string; vendor: string; categoryId: string | null; status: string };
type Cat = { id: string; parent_id: string | null; path: string; name_en: string; active: boolean; stock_tracked: boolean; expiry_required: boolean; position: number };

type Db = ReturnType<typeof connect>['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const rows = async <T>(tx: Tx, query: SQL) => rowsOf<T>(await tx.execute(query));
const list = (ids: string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);
const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v); // MariaDB keeps JSON as text
const CAT_COLUMNS = sql`cast(id as char) as id, cast(parent_id as char) as parent_id, path, name_en, active, stock_tracked, expiry_required, position`;
const toCat = (c: Cat): Cat => ({ ...c, active: Boolean(c.active), stock_tracked: Boolean(c.stock_tracked), expiry_required: Boolean(c.expiry_required) });

const csv = (rows: (string | null)[][]) => '﻿' + rows.map((r) => r.map((c) => { const s = c ?? ''; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

async function apply(db: Db) {
  const batch = `cleanup-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 18)}`; // to the millisecond
  const report: string[][] = [];
  await db.transaction(async (tx) => {
    const audit = (action: string, entityType: string, entityId: string | null, before: unknown, after: unknown) =>
      tx.execute(sql`insert into audit_events (organisation_id, action, entity_type, entity_id, \`before\`, \`after\`) values (${ORG}, ${action}, ${entityType}, ${entityId}, ${before === null ? null : JSON.stringify(before)}, ${JSON.stringify(after)})`);
    const cats = new Map((await rows<Cat>(tx, sql`select ${CAT_COLUMNS} from categories where organisation_id = ${ORG}`)).map((c) => [c.path, toCat(c)]));

    // 1. New categories, parents first (NEW_CATEGORIES lists them in that order)
    const created: string[] = [];
    for (const n of NEW_CATEGORIES) {
      if (cats.has(n.path)) continue;
      const parts = n.path.split('-');
      const parent = parts.length > 1 ? cats.get(parts.slice(0, -1).join('-')) : undefined;
      if (parts.length > 1 && !parent) throw new Error(`Parent of ${n.path} is missing`);
      const siblings = [...cats.values()].filter((c) => c.parent_id === (parent?.id ?? null));
      const tracked = n.path === 'SRV-SUP' ? true : parent?.stock_tracked ?? true; // supplies are goods, unlike the other services
      await tx.execute(sql`insert into categories (organisation_id, parent_id, code, path, depth, name_en, name_tet, position, stock_tracked, expiry_required)
        values (${ORG}, ${parent?.id ?? null}, ${parts.at(-1)!}, ${n.path}, ${parts.length}, ${n.name}, ${n.name}, ${Math.max(-1, ...siblings.map((s) => s.position)) + 1}, ${tracked}, ${parent?.expiry_required ?? false})`);
      const [row] = (await rows<Cat>(tx, sql`select ${CAT_COLUMNS} from categories where organisation_id = ${ORG} and path = ${n.path}`)).map(toCat);
      cats.set(n.path, row);
      created.push(row.id);
    }
    // 2. Renames, and the categories products move out of (closed, not deleted: codes are fixed once used)
    const renamed: { id: string; name: string }[] = [], closed: string[] = [];
    for (const c of CATEGORY_CHANGES) {
      const from = cats.get(c.from);
      if (!from) continue;
      if (c.from === c.to && from.name_en !== c.name) {
        await tx.execute(sql`update categories set name_en = ${c.name}, name_tet = ${c.name} where id = ${from.id}`);
        renamed.push({ id: from.id, name: from.name_en });
      }
      if (c.from !== c.to && from.active) { await tx.execute(sql`update categories set active = false where id = ${from.id}`); closed.push(from.id); }
    }
    for (const parentPath of new Set(CATEGORY_CHANGES.filter((c) => c.from !== c.to).map((c) => c.from.split('-').slice(0, -1).join('-')))) {
      const parent = cats.get(parentPath);
      const [open] = await rows(tx, sql`select 1 from categories where parent_id = ${parent?.id ?? null} and active`);
      if (parent?.active && !open) { await tx.execute(sql`update categories set active = false where id = ${parent.id}`); closed.push(parent.id); }
    }
    await audit('catalogue.cleanup_batch', 'batch', batch, null, { created, renamed, closed });

    // 3. Products
    const products = await rows<Product>(tx, sql`select cast(p.id as char) as id, p.title, p.vendor, p.product_type, p.status, cast(p.category_id as char) as category_id, c.path
      from products p left join categories c on c.id = p.category_id where p.organisation_id = ${ORG} order by p.id`);
    const colours = new Set((await rows<{ c: string }>(tx, sql`select distinct lower(trim(substring_index(title, ' / ', 1))) as c from variants where title like '% / %'`)).map((r) => r.c));
    const onlyColour = new Map((await rows<{ id: string; c: string }>(tx, sql`select cast(o.product_id as char) as id, json_unquote(json_extract(o.\`values\`, '$[0]')) as c from product_options o where o.name in ('Color', 'Colour') and json_length(o.\`values\`) = 1`)).map((r) => [r.id, r.c]));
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
      await tx.execute(sql`update products set title = ${after.title}, vendor = ${after.vendor}, category_id = ${after.categoryId}, status = ${after.status}, updated_at = now() where id = ${x.p.id}`);
      // Services aren't stock-tracked; the undo flips back exactly the variants this changed
      let flipped: string[] = [];
      if (after.categoryId !== before.categoryId) {
        const tracked = cats.get(x.path!)!.stock_tracked;
        flipped = (await rows<{ id: string }>(tx, sql`select cast(si.variant_id as char) as id from stock_items si join variants v on v.id = si.variant_id
          where v.product_id = ${x.p.id} and si.tracked <> ${tracked}`)).map((r) => r.id);
        if (flipped.length) await tx.execute(sql`update stock_items set tracked = ${tracked} where variant_id in (${list(flipped)})`);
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

async function revert(db: Db, batch: string) {
  await db.transaction(async (tx) => {
    // Runs before batch names had milliseconds could share one: their category changes are added together
    type Head = { created: string[]; renamed: { id: string; name: string }[]; closed: string[] };
    const heads = (await rows<{ after: unknown }>(tx, sql`
      select \`after\` from audit_events where action = 'catalogue.cleanup_batch' and entity_id = ${batch} order by id`)).map((h) => ({ after: json(h.after) as Head }));
    if (!heads.length) throw new Error(`No clean-up batch called ${batch}`);
    const head = { after: { created: heads.flatMap((h) => h.after.created), renamed: heads.flatMap((h) => h.after.renamed), closed: heads.flatMap((h) => h.after.closed) } };
    const [done] = await rows(tx, sql`select 1 from audit_events where action = 'catalogue.cleanup_undo' and entity_id = ${batch}`);
    if (done) throw new Error(`${batch} has already been undone`);
    const changes = (await rows<{ entity_id: string; before: unknown; after: unknown }>(tx, sql`select entity_id, \`before\`, \`after\` from audit_events
      where action = 'catalogue.cleanup' and json_unquote(json_extract(\`after\`, '$.batch')) = ${batch}`)).map((r) => ({ entity_id: r.entity_id, before: json(r.before) as Values, after: json(r.after) as Values }));
    const kept: string[] = [];
    for (const r of changes) {
      const [now] = await rows<Values>(tx, sql`select title, vendor, cast(category_id as char) as categoryId, status from products where id = ${r.entity_id}`);
      if (!now) continue;
      const keys = ['title', 'vendor', 'categoryId', 'status'] as const;
      const back = Object.fromEntries(keys.map((k) => [k, now[k] === r.after[k] ? r.before[k] : now[k]])) as Values;
      if (keys.some((k) => now[k] !== r.after[k])) kept.push(r.entity_id);
      await tx.execute(sql`update products set title = ${back.title}, vendor = ${back.vendor}, category_id = ${back.categoryId}, status = ${back.status}, updated_at = now() where id = ${r.entity_id}`);
      const flipped = (r.before as Values & { flipped?: string[] }).flipped ?? [];
      if (flipped.length && back.categoryId === r.before.categoryId) await tx.execute(sql`update stock_items set tracked = not tracked where variant_id in (${list(flipped)})`);
    }
    for (const r of head.after.renamed) await tx.execute(sql`update categories set name_en = ${r.name}, name_tet = ${r.name} where id = ${r.id}`);
    if (head.after.closed.length) await tx.execute(sql`update categories set active = true where id in (${list(head.after.closed)})`);
    // Children before parents; a category something now uses stays, closed
    for (const id of [...head.after.created].reverse()) {
      const [used] = await rows(tx, sql`select 1 from products where category_id = ${id} union all select 1 from categories where parent_id = ${id} limit 1`);
      if (used) await tx.execute(sql`update categories set active = false where id = ${id}`);
      else await tx.execute(sql`delete from categories where id = ${id}`);
    }
    await tx.execute(sql`insert into audit_events (organisation_id, action, entity_type, entity_id, \`after\`) values (${ORG}, 'catalogue.cleanup_undo', 'batch', ${batch}, ${JSON.stringify({ products: changes.length, kept })})`);
    console.log(`Undid ${batch}: ${changes.length} products put back${kept.length ? `; ${kept.length} kept later edits (${kept.slice(0, 10).join(', ')}${kept.length > 10 ? '…' : ''})` : ''}`);
  });
}

async function main() {
  const { pool, db } = connect(staging);
  try {
    if (undo) await revert(db, undo);
    else await apply(db);
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
