import { sql } from 'drizzle-orm';
import { affectedRows, currentOrgId, getDb, rowsOf } from './lib/db/client';
import { loadCatalogFromDb } from './lib/db/load-catalog';
import { cell, effectOf, ROLES } from './lib/permissions/matrix';

// Permissions added after the first deploy. Granted from the matrix once, when no role has them yet, so a role
// change made later on the Roles page is never undone.
const NEW_PERMISSIONS = ['price.special.propose', 'price.special.approve', 'category.manage'] as const;

// Fills in base data a MySQL database set up before 30 Nov can be missing: the organisation row, and prices in
// cents (the back office, till and checkout read price_cents; the catalogue import used to leave it empty).
// Only empty values are filled, so on a database that is already right this changes nothing.
export async function repairBaseData() {
  if (!process.env.DATABASE_URL && !process.env.MYSQL_DATABASE_URL) return;
  try {
    const db = getDb();
    // Hostinger doesn't run migrations: create tables added after the first deploy (same as lib/db/mysql-migrations)
    await db.execute(sql`create table if not exists saved_lists (account_id bigint not null, organisation_id bigint not null, items json not null, updated_at datetime(3) not null default current_timestamp(3), constraint saved_lists_account_id primary key (account_id))`);
    await db.execute(sql`create table if not exists special_prices (id bigint auto_increment not null, organisation_id bigint not null, company_id bigint, group_type varchar(12), product_id bigint not null, price_cents int, previous_cents int, status varchar(12) not null, reason text, proposed_by bigint not null, proposed_at datetime(3) not null default current_timestamp(3), decided_by bigint, decided_at datetime(3), note text, constraint special_prices_id primary key (id), index special_prices_target_idx (organisation_id, product_id, status), index special_prices_company_idx (company_id))`);
    await db.execute(sql`create table if not exists customer_logos (id bigint auto_increment not null, organisation_id bigint not null, account_id bigint, company_id bigint, name varchar(80) not null, file varchar(80) not null, added_by varchar(10) not null, staff_id bigint, set_up_at datetime(3), set_up_by bigint, created_at datetime(3) not null default current_timestamp(3), removed_at datetime(3), constraint customer_logos_id primary key (id), index customer_logos_account_idx (organisation_id, account_id), index customer_logos_company_idx (organisation_id, company_id))`);
    await db.execute(sql`create table if not exists payment_photos (id bigint auto_increment not null, organisation_id bigint not null, payment_id bigint not null, photo mediumtext not null, created_at datetime(3) not null, constraint payment_photos_id primary key (id), index payment_photos_payment_idx (payment_id))`);
    let granted = 0;
    for (const permission of NEW_PERMISSIONS) {
      const [{ n }] = rowsOf<{ n: number }>(await db.execute(sql`select count(*) as n from role_permissions where permission = ${permission}`));
      if (Number(n) > 0) continue;
      for (const role of ROLES) {
        const c = cell(role, permission);
        if (!c) continue;
        const r = await db.execute(sql`insert ignore into role_permissions (organisation_id, role_id, permission, effect, rule)
          select organisation_id, id, ${permission}, ${effectOf(c)}, ${typeof c === 'object' ? JSON.stringify(c.limited) : null} from roles where \`key\` = ${role}`);
        granted += affectedRows(r);
      }
    }
    if (granted) console.log(`[setup] Granted ${granted} new role permissions`);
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
