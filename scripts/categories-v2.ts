// Moves the catalogue onto category tree version 2 (modules/catalogue/tree.ts, Han, 12 Dec 2026): eight
// categories of what the item is (Clothing, Uniforms, Footwear, PPE, First aid, Workplace safety,
// Accessories, Services), one level of sub-categories each. Old categories are closed, not deleted (codes are
// fixed once used, and promotions or reports may name them); an old code is reused where it means the same
// thing. Products follow their old category's `from` mapping, then the misfiles below are corrected.
// Shopify is not touched. Everything runs in one transaction and goes to the audit log, which the undo reads.
//
//   npm run db:backup                                  first, always (MYSQL_DATABASE_URL=… for another database)
//   npx tsx scripts/categories-v2.ts --dry-run         counts and a CSV of what would change, writes nothing
//   npx tsx scripts/categories-v2.ts                   applies; prints the batch name
//   npx tsx scripts/categories-v2.ts --undo <batch>    puts back every value the batch changed
//
// Add "staging" to run against the staging database. The undo restores a product only where its category is
// still what the batch set, so later edits by staff are kept (and listed).
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { sql, type SQL } from 'drizzle-orm';
import { connect, rowsOf } from './db';
import { ATTRIBUTES, categoryTree, TREE } from '../modules/catalogue/tree';

config({ path: '.env.local', quiet: true });
const args = process.argv.slice(2);
const staging = args.includes('staging');
const dryRun = args.includes('--dry-run');
const undo = args.includes('--undo') ? args[args.indexOf('--undo') + 1] : null;
const ORG = Number(process.env.ORGANISATION_ID ?? 1);

/** Products filed in the wrong place under version 1, by product ID (from the title scan of 12 Dec 2026). */
const MOVES: Record<string, string> = {
  '9477952667944': 'ACC-SOC', '9477952471336': 'ACC-SOC', '8466760696104': 'ACC-SOC', // socks under boots and scrubs
  '8589999407400': 'ACC-BEL', // a belt under shoes
  '8223951126824': 'ACC-FLG', // flags under bags
  '8121500205352': 'PPE-WAT', // life vest under harnesses
  '8192176980264': 'FAD-AED', // defibrillator pads under first aid kits
  '8473263243560': 'SAF-SGN', '8473262719272': 'SAF-SGN', '8473262981416': 'SAF-SGN', // first aid stickers
  '8471894524200': 'CLO-BLA', '8471906648360': 'CLO-BLA', '8471891181864': 'CLO-BLA', // suit jackets under printing supplies
  '9687664066856': 'CLO-BLA', '8471899668776': 'CLO-BLA', '8471899210024': 'CLO-BLA',
  '8313523470632': 'UNI-APR', '8217660850472': 'UNI-APR', '8792926159144': 'UNI-APR', // aprons under chef wear
  '8562982813992': 'UNI-CHF', '8545216332072': 'UNI-CHF', // chef's hat under aprons, chef polo under polos
  '8816345055528': 'PPE-BOD', // knee pad inserts under bags
};
/** Hi-vis vests filed as clothing go to PPE › Hi-vis. */
const HI_VIS_VEST = /(hi-?vis|high[- ]vis|safety).*\bvests?\b/i;

type Product = { id: string; title: string; status: string; category_id: string | null; path: string | null };
type Cat = { id: string; parent_id: string | null; path: string; depth: number; name_en: string; active: boolean; stock_tracked: boolean; expiry_required: boolean; position: number };
type CatState = Omit<Cat, 'path' | 'depth'>;

type Db = ReturnType<typeof connect>['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const rows = async <T>(tx: Tx, query: SQL) => rowsOf<T>(await tx.execute(query));
const list = (ids: string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);
const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v); // a driver may hand JSON back as text
const CAT_COLUMNS = sql`cast(id as text) as id, cast(parent_id as text) as parent_id, path, depth, name_en, active, stock_tracked, expiry_required, position`;
const toCat = (c: Cat): Cat => ({ ...c, active: Boolean(c.active), stock_tracked: Boolean(c.stock_tracked), expiry_required: Boolean(c.expiry_required) });
const state = (c: Cat): CatState => ({ id: c.id, parent_id: c.parent_id, name_en: c.name_en, active: c.active, stock_tracked: c.stock_tracked, expiry_required: c.expiry_required, position: c.position });

const csv = (rows: (string | null)[][]) => '﻿' + rows.map((r) => r.map((c) => { const s = c ?? ''; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

class DryRun extends Error {}

async function apply(db: Db) {
  const batch = `categories-v2-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 18)}`;
  const report: string[][] = [];
  await db.transaction(async (tx) => {
    const audit = (action: string, entityType: string, entityId: string | null, before: unknown, after: unknown) =>
      tx.execute(sql`insert into audit_events (organisation_id, action, entity_type, entity_id, "before", "after") values (${ORG}, ${action}, ${entityType}, ${entityId}, ${before === null ? null : JSON.stringify(before)}, ${JSON.stringify(after)})`);
    const load = async () => new Map((await rows<Cat>(tx, sql`select ${CAT_COLUMNS} from categories where organisation_id = ${ORG}`)).map((c) => [c.path, toCat(c)]));
    const old = await load();

    // 1. The new tree: reuse a row with the same path, else add one (parents come first in TREE)
    const created: string[] = [], updated: CatState[] = [];
    for (const n of categoryTree()) {
      const parentId = n.parentPath ? (await load()).get(n.parentPath)!.id : null;
      const want = { parent_id: parentId, name_en: n.nameEn, active: true, stock_tracked: n.stockTracked, expiry_required: n.expiryRequired, position: n.position };
      const was = old.get(n.path);
      if (!was) {
        await tx.execute(sql`insert into categories (organisation_id, parent_id, code, path, depth, name_en, position, stock_tracked, expiry_required)
          values (${ORG}, ${parentId}, ${n.code}, ${n.path}, ${n.depth}, ${n.nameEn}, ${n.position}, ${n.stockTracked}, ${n.expiryRequired})`);
        created.push((await load()).get(n.path)!.id);
      } else if ((Object.keys(want) as (keyof typeof want)[]).some((k) => was[k] !== want[k])) {
        await tx.execute(sql`update categories set parent_id = ${parentId}, name_en = ${n.nameEn}, active = true, stock_tracked = ${n.stockTracked}, expiry_required = ${n.expiryRequired}, position = ${n.position} where id = ${was.id}`);
        updated.push(state(was));
      }
    }
    // 2. Close every other category
    const keep = new Set(TREE.map((d) => d.path));
    const closed = [...old.values()].filter((c) => !keep.has(c.path) && c.active);
    if (closed.length) await tx.execute(sql`update categories set active = false where id in (${list(closed.map((c) => c.id))})`);
    // 3. Attributes on the new categories (the old categories keep theirs)
    const cats = await load();
    const attrs = new Map((await rows<{ id: string; code: string }>(tx, sql`select cast(id as text) as id, code from attribute_definitions where organisation_id = ${ORG}`)).map((a) => [a.code, a.id]));
    const links: { categoryId: string; attributeId: string }[] = [];
    for (const a of ATTRIBUTES) {
      const attributeId = attrs.get(a.code);
      if (!attributeId) continue;
      for (const p of a.categories) {
        const categoryId = cats.get(p)?.id;
        if (!categoryId) continue;
        const [has] = await rows(tx, sql`select 1 from category_attributes where category_id = ${categoryId} and attribute_id = ${attributeId}`);
        if (has) continue;
        await tx.execute(sql`insert into category_attributes (organisation_id, category_id, attribute_id) values (${ORG}, ${categoryId}, ${attributeId})`);
        links.push({ categoryId, attributeId });
      }
    }
    await audit('catalogue.categories_v2_batch', 'batch', batch, null, { created, updated, closed: closed.map((c) => c.id), links });

    // 4. Products
    const to = new Map<string, string>(TREE.flatMap((d) => (d.from ?? []).map((f) => [f, d.path] as [string, string])));
    const products = await rows<Product>(tx, sql`select cast(p.id as text) as id, p.title, p.status, cast(p.category_id as text) as category_id, c.path
      from products p left join categories c on c.id = p.category_id where p.organisation_id = ${ORG} order by p.id`);
    let changed = 0;
    const left: string[] = [];
    for (const p of products) {
      let path = p.path && (to.get(p.path) ?? (keep.has(p.path) ? p.path : null));
      let why = path && path !== p.path ? 'new tree' : '';
      if (p.path && HI_VIS_VEST.test(p.title) && !/jacket|coat|shirt|polo/i.test(p.title) && path !== 'PPE-HVS' && (path ?? '').match(/^(CLO|UNI)-/)) { path = 'PPE-HVS'; why = 'hi-vis vest'; }
      if (MOVES[p.id]) { path = MOVES[p.id]; why = 'misfiled'; }
      if (p.path && !path) { left.push(`${p.id} ${p.path} ${p.title}`); continue; }
      if (!path || path === p.path) continue;
      const cat = cats.get(path)!;
      await tx.execute(sql`update products set category_id = ${cat.id}, updated_at = now() where id = ${p.id}`);
      const flipped = (await rows<{ id: string }>(tx, sql`select cast(si.variant_id as text) as id from stock_items si join variants v on v.id = si.variant_id
        where v.product_id = ${p.id} and si.tracked <> ${cat.stock_tracked}`)).map((r) => r.id);
      if (flipped.length) await tx.execute(sql`update stock_items set tracked = ${cat.stock_tracked} where variant_id in (${list(flipped)})`);
      await audit('catalogue.categories_v2', 'product', p.id, { categoryId: p.category_id, flipped }, { categoryId: cat.id, batch });
      report.push([p.id, p.status, p.title, p.path ?? '', path, why]);
      changed++;
    }
    if (left.length) throw new Error(`No place in the new tree for:\n${left.join('\n')}`);

    const byNew = new Map<string, number>();
    for (const p of await rows<{ path: string; n: number }>(tx, sql`select c.path, count(*)::int as n from products p join categories c on c.id = p.category_id where p.organisation_id = ${ORG} and p.status = 'active' group by c.path`)) byNew.set(p.path, Number(p.n));
    console.log(`${batch}: ${created.length} categories added, ${updated.length} reused or renamed, ${closed.length} closed, ${links.length} attribute links added; ${changed} of ${products.length} products moved (${report.filter((r) => r[5] === 'misfiled').length} misfiled, ${report.filter((r) => r[5] === 'hi-vis vest').length} hi-vis vests)`);
    console.log('Active products by category: ' + TREE.filter((d) => d.path.includes('-')).map((d) => `${d.path} ${byNew.get(d.path) ?? 0}`).join(', '));
    const stray = [...byNew.entries()].filter(([p]) => !keep.has(p));
    if (stray.length) throw new Error(`Active products still in closed categories: ${stray.map(([p, n]) => `${p} ${n}`).join(', ')}`);
    if (dryRun) throw new DryRun();
  }).catch((e) => { if (!(e instanceof DryRun)) throw e; console.log('Dry run: nothing written.'); });

  const dir = path.join(process.cwd(), 'exports');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${dryRun ? 'dry-run-' : ''}${batch}.csv`);
  fs.writeFileSync(file, csv([['Product ID', 'Status', 'Title', 'Category before', 'Category after', 'Why'], ...report]));
  console.log(`List of moves: ${path.relative(process.cwd(), file)}`);
}

async function revert(db: Db, batch: string) {
  await db.transaction(async (tx) => {
    type Head = { created: string[]; updated: CatState[]; closed: string[]; links: { categoryId: string; attributeId: string }[] };
    const [h] = await rows<{ after: unknown }>(tx, sql`select "after" from audit_events where action = 'catalogue.categories_v2_batch' and entity_id = ${batch}`);
    if (!h) throw new Error(`No category batch called ${batch}`);
    const head = json(h.after) as Head;
    const [done] = await rows(tx, sql`select 1 from audit_events where action = 'catalogue.categories_v2_undo' and entity_id = ${batch}`);
    if (done) throw new Error(`${batch} has already been undone`);
    const changes = (await rows<{ entity_id: string; before: unknown; after: unknown }>(tx, sql`select entity_id, "before", "after" from audit_events
      where action = 'catalogue.categories_v2' and ("after" #>> '{batch}') = ${batch}`)).map((r) => ({ id: r.entity_id, before: json(r.before) as { categoryId: string | null; flipped: string[] }, after: json(r.after) as { categoryId: string } }));
    const kept: string[] = [];
    for (const r of changes) {
      const [now] = await rows<{ c: string | null }>(tx, sql`select cast(category_id as text) as c from products where id = ${r.id}`);
      if (!now) continue;
      if (now.c !== r.after.categoryId) { kept.push(r.id); continue; }
      await tx.execute(sql`update products set category_id = ${r.before.categoryId}, updated_at = now() where id = ${r.id}`);
      if (r.before.flipped.length) await tx.execute(sql`update stock_items set tracked = not tracked where variant_id in (${list(r.before.flipped)})`);
    }
    for (const l of head.links) await tx.execute(sql`delete from category_attributes where category_id = ${l.categoryId} and attribute_id = ${l.attributeId}`);
    for (const c of head.updated) await tx.execute(sql`update categories set parent_id = ${c.parent_id}, name_en = ${c.name_en}, active = ${c.active}, stock_tracked = ${c.stock_tracked}, expiry_required = ${c.expiry_required}, position = ${c.position} where id = ${c.id}`);
    if (head.closed.length) await tx.execute(sql`update categories set active = true where id in (${list(head.closed)})`);
    for (const id of [...head.created].reverse()) {
      const [used] = await rows(tx, sql`select 1 from products where category_id = ${id} union all select 1 from categories where parent_id = ${id} limit 1`);
      if (used) await tx.execute(sql`update categories set active = false where id = ${id}`);
      else await tx.execute(sql`delete from categories where id = ${id}`);
    }
    await tx.execute(sql`insert into audit_events (organisation_id, action, entity_type, entity_id, "after") values (${ORG}, 'catalogue.categories_v2_undo', 'batch', ${batch}, ${JSON.stringify({ products: changes.length, kept })})`);
    console.log(`Undid ${batch}: ${changes.length - kept.length} products put back${kept.length ? `; ${kept.length} kept later edits (${kept.slice(0, 10).join(', ')})` : ''}`);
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
