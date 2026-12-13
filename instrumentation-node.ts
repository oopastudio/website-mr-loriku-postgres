import path from 'node:path';
import { sql } from 'drizzle-orm';
import { affectedRows, currentOrgId, getDb, rowsOf } from './lib/db/client';
import { reloadCatalog, startCatalogRefresh } from './lib/catalog-sync';
import { cell, effectOf, ROLES } from './lib/permissions/matrix';

// Permissions added after the first deploy. Granted from the matrix once, when no role has them yet, so a role
// change made later on the Roles page is never undone.
const NEW_PERMISSIONS = ['price.special.propose', 'price.special.approve', 'category.manage'] as const;

// Brings the database up to date when the server starts: runs any migrations in lib/db/migrations that haven't
// been applied yet (so a deploy needs no separate migrate step; set SKIP_DB_MIGRATE=1 to turn this off), then
// grants permissions added after the first deploy and fills in base data that can be missing: the organisation
// row, and prices in cents. Only missing values are filled, so on a database that is already right this changes nothing.
export async function repairBaseData() {
  if (!process.env.DATABASE_URL) return;
  try {
    if (process.env.SKIP_DB_MIGRATE !== '1') await migrateDatabase();
    const db = getDb();
    let granted = 0;
    for (const permission of NEW_PERMISSIONS) {
      const [{ n }] = rowsOf<{ n: number }>(await db.execute(sql`select count(*) as n from role_permissions where permission = ${permission}`));
      if (Number(n) > 0) continue;
      for (const role of ROLES) {
        const c = cell(role, permission);
        if (!c) continue;
        const r = await db.execute(sql`insert into role_permissions (organisation_id, role_id, permission, effect, rule)
          select organisation_id, id, ${permission}, ${effectOf(c)}, ${typeof c === 'object' ? JSON.stringify(c.limited) : null}::jsonb from roles where "key" = ${role}
          on conflict do nothing`);
        granted += affectedRows(r);
      }
    }
    if (granted) console.log(`[setup] Granted ${granted} new role permissions`);
    const org = await db.execute(sql`insert into organisations (id, code, name) values (${currentOrgId()}, 'MRL', 'Mr. Loriku') on conflict do nothing`);
    const prices = await db.execute(sql`update variants set price_cents = round(price * 100),
      compare_at_cents = case when compare_at_price is null then null else round(compare_at_price * 100) end
      where price_cents is null`);
    const o = affectedRows(org), p = affectedRows(prices);
    // Rows seeded with explicit ids leave the id sequence behind; move it past the highest id
    await db.execute(sql`select setval(pg_get_serial_sequence('organisations', 'id'), greatest((select max(id) from organisations), 1))`);
    if (o || p) console.log(`[setup] Filled in base data: ${o} organisation row, ${p} variant prices`);
  } catch (e) {
    console.error('[setup] Could not check base data', e);
  }
}

/** Applies the migrations in lib/db/migrations that this database hasn't had yet (drizzle keeps the list). */
async function migrateDatabase() {
  const { drizzle } = await import('drizzle-orm/postgres-js');
  const { migrate } = await import('drizzle-orm/postgres-js/migrator');
  const postgres = (await import('postgres')).default;
  const client = postgres((process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL)!, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), 'lib/db/migrations') });
  } finally {
    await client.end();
  }
}

// Node.js part of instrumentation.ts (kept apart so the edge build never sees the database driver):
// loads the catalogue from the database into memory for lib/catalog.ts, then keeps it current (lib/catalog-sync.ts:
// reloaded after changes and at least once a minute). If there's no database configured or it can't be reached,
// the site keeps using the JSON export in data/ and logs why.
export async function loadCatalog() {
  await repairBaseData();
  if (!process.env.DATABASE_URL) return;
  const started = Date.now();
  await reloadCatalog();
  const catalog = (globalThis as typeof globalThis & { __mlCatalog?: { products: unknown[]; collections: unknown[] } }).__mlCatalog;
  if (catalog) console.log(`[catalog] Loaded ${catalog.products.length} products and ${catalog.collections.length} collections from the database in ${Date.now() - started}ms`);
  else console.warn('[catalog] Using the JSON export (no products in the database, or it could not be reached). Run `npm run db:import`.');
  startCatalogRefresh();
}
