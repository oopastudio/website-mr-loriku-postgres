import { sql } from 'drizzle-orm';
import { affectedRows, currentOrgId, getDb } from './lib/db/client';
import { loadCatalogFromDb } from './lib/db/load-catalog';

// Fills in base data a MySQL database set up before 30 Nov can be missing: the organisation row, and prices in
// cents (the back office, till and checkout read price_cents; the catalogue import used to leave it empty).
// Only empty values are filled, so on a database that is already right this changes nothing.
export async function repairBaseData() {
  if (!process.env.DATABASE_URL && !process.env.MYSQL_DATABASE_URL) return;
  try {
    const db = getDb();
    const org = await db.execute(sql`insert ignore into organisations (id, code, name) values (${currentOrgId()}, 'MRL', 'Mr. Loriku')`);
    const prices = await db.execute(sql`update variants set price_cents = round(price * 100),
      compare_at_cents = case when compare_at_price is null then null else round(compare_at_price * 100) end
      where price_cents is null`);
    const o = affectedRows(org), p = affectedRows(prices);
    if (o || p) console.log(`[setup] Filled in base data: ${o} organisation row, ${p} variant prices`);
  } catch (e) {
    console.error('[setup] Could not check base data', e);
  }
}

// Node.js part of instrumentation.ts (kept apart so the edge build never sees the database driver):
// loads the catalogue from the database into memory for lib/catalog.ts. If there's no database configured
// or it can't be reached, the site keeps using the JSON export in data/ and logs why.
export async function loadCatalog() {
  await repairBaseData();
  if (!process.env.DATABASE_URL) return;
  try {
    const started = Date.now();
    const catalog = await loadCatalogFromDb();
    if (!catalog.products.length) {
      console.warn('[catalog] The database has no products; using the JSON export. Run `npm run db:import`.');
      return;
    }
    (globalThis as typeof globalThis & { __mlCatalog?: unknown }).__mlCatalog = catalog;
    console.log(`[catalog] Loaded ${catalog.products.length} products and ${catalog.collections.length} collections from the database in ${Date.now() - started}ms`);
  } catch (e) {
    console.error('[catalog] Could not load from the database; using the JSON export.', e);
  }
}
