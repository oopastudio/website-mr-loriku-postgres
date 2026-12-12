// Seeds the platform: the first location, currencies, settings defaults, the six roles and the
// permission matrix. Safe to re-run: roles' permissions are re-synced from lib/permissions/matrix.ts,
// existing settings and staff are left alone.
//
//   npm run db:seed                 platform data only
//   npm run db:seed -- test-staff   also one test account per role (development and staging only)
//   npm run db:seed -- staging      against the staging database
//
// TEST ACCOUNTS (development only, refused when NODE_ENV=production). Each has two-factor already set
// up so you can sign in as every role; get the current six-digit code with `npm run dev:totp`.
import { config } from 'dotenv';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../lib/db/schema';
import { affectedRows, connect, rowsOf } from './db';
import { PERMISSIONS, ROLE_NAMES, ROLES, cell, effectOf, type RoleKey } from '../lib/permissions/matrix';
import { SETTINGS, SETTING_KEYS } from '../lib/settings/defaults';
import { allocate } from '../lib/numbering';
import { encrypt } from '../lib/crypto';
import { hashSecret, newTotpSecret, pinFields } from '../modules/identity/passwords';
import { ATTRIBUTES, categoryTree } from '../modules/catalogue/tree';
import { ensureStockItems } from '../modules/inventory/stock-items';
import { ensureWmsSupplier } from '../modules/wms/supplier';
import { sql } from 'drizzle-orm';

config({ path: '.env.local' });

export const TEST_STAFF: { role: RoleKey; name: string; email: string; password: string; pin: string }[] = [
  { role: 'owner', name: 'Test Owner', email: 'owner@mrloriku.test', password: 'bUwh-Rkgd-pjEy', pin: '5308' },
  { role: 'manager', name: 'Test Manager', email: 'manager@mrloriku.test', password: 'XWWd-7sSL-Mrk2', pin: '2175' },
  { role: 'cashier', name: 'Test Cashier', email: 'cashier@mrloriku.test', password: 'XEmd-VufF-KCjf', pin: '6931' },
  { role: 'sales_staff', name: 'Test Sales Staff', email: 'sales@mrloriku.test', password: '55QH-mhzs-fX25', pin: '4391' },
  { role: 'logistics', name: 'Test Logistics', email: 'logistics@mrloriku.test', password: 'W2Lq-BTrK-zapt', pin: '9256' },
  { role: 'accountant', name: 'Test Accountant', email: 'accountant@mrloriku.test', password: 'ZjFZ-ZLXw-N6hk', pin: '7381' },
];

async function main() {
  const staging = process.argv.includes('staging');
  const withStaff = process.argv.includes('test-staff');
  if (withStaff && process.env.NODE_ENV === 'production') throw new Error('Test staff accounts are never seeded in production.');
  const organisationId = Number(process.env.ORGANISATION_ID ?? 1);
  const { pool, db } = connect(staging);
  const { locations, currencies, settings, roles, rolePermissions, staff, staffRoles } = schema;

  await db.transaction(async (tx) => {
    // The business itself: a fresh database has no row for it (30 Nov)
    await tx.insert(schema.organisations).values({ id: organisationId, code: 'MRL', name: 'Mr. Loriku' }).onConflictDoUpdate({ target: [schema.organisations.code], set: { code: sql`${schema.organisations.code}` } });
    // The id was given explicitly, so move the id sequence past it
    await tx.execute(sql`select setval(pg_get_serial_sequence('organisations', 'id'), greatest((select max(id) from organisations), 1))`);
    // Prices in cents, which the back office, till and checkout read: a catalogue imported before 30 Nov left them
    // empty. Only empty ones are filled, so a re-run changes nothing.
    await tx.update(schema.variants).set({
      priceCents: sql`round(${schema.variants.price} * 100)`,
      compareAtCents: sql`case when ${schema.variants.compareAtPrice} is null then null else round(${schema.variants.compareAtPrice} * 100) end`,
    }).where(sql`${schema.variants.priceCents} is null`);
    // Location and currencies (brief A7: one location, the shop; USD base)
    await tx.insert(locations).values({ organisationId, code: 'DIL-01', name: 'Mr. Loriku Dili', type: 'shop', timezone: 'Asia/Dili' }).onConflictDoUpdate({ target: [locations.organisationId, locations.code], set: { code: sql`${locations.code}` } });
    await tx.insert(currencies).values([
      { organisationId, code: 'USD', name: 'US dollar' },
      { organisationId, code: 'EUR', name: 'Euro' },
      { organisationId, code: 'AUD', name: 'Australian dollar' },
    ]).onConflictDoUpdate({ target: [currencies.organisationId, currencies.code], set: { code: sql`${currencies.code}` } });

    // Settings defaults; never overwrite a value someone has changed
    await tx.insert(settings).values(SETTING_KEYS.map((key) => ({ organisationId, key, value: SETTINGS[key].default as object }))).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { key: sql`${settings.key}` } });

    // Roles, then the matrix re-synced for each role
    for (const key of ROLES) {
      await tx.insert(roles).values({ organisationId, key, nameEn: ROLE_NAMES[key] })
        .onConflictDoUpdate({ target: [roles.organisationId, roles.key], set: { nameEn: ROLE_NAMES[key] } });
    }
    const roleRows = await tx.select().from(roles).where(and(eq(roles.organisationId, organisationId), inArray(roles.key, [...ROLES])));
    const roleId = new Map(roleRows.map((r) => [r.key as RoleKey, r.id]));
    await tx.delete(rolePermissions).where(eq(rolePermissions.organisationId, organisationId));
    const grants = PERMISSIONS.flatMap((permission) =>
      ROLES.flatMap((role) => {
        const c = cell(role, permission);
        if (!c) return [];
        return [{ organisationId, roleId: roleId.get(role)!, permission, effect: effectOf(c), rule: typeof c === 'object' ? c.limited : null }];
      }),
    );
    await tx.insert(rolePermissions).values(grants);
    console.log(`Roles: ${ROLES.length}, permission grants: ${grants.length}`);

    // Category tree and attributes (spec section 2). Existing rows keep their codes and names.
    const { categories, attributeDefinitions, categoryAttributes } = schema;
    const idByPath = new Map<string, number>();
    for (const n of categoryTree()) {
      const parentId = n.parentPath ? idByPath.get(n.parentPath)! : null;
      await tx.insert(categories).values({ organisationId, parentId, code: n.code, path: n.path, depth: n.depth, nameEn: n.nameEn, position: n.position, stockTracked: n.stockTracked, expiryRequired: n.expiryRequired }).onConflictDoUpdate({ target: [categories.organisationId, categories.path], set: { path: sql`${categories.path}` } });
      const [row] = await tx.select({ id: categories.id }).from(categories).where(and(eq(categories.organisationId, organisationId), eq(categories.path, n.path)));
      idByPath.set(n.path, row.id);
    }
    for (const a of ATTRIBUTES) {
      await tx.insert(attributeDefinitions).values({ organisationId, code: a.code, nameEn: a.nameEn, type: a.type, allowedValues: a.values ?? null, variantAxis: a.variantAxis }).onConflictDoUpdate({ target: [attributeDefinitions.organisationId, attributeDefinitions.code], set: { code: sql`${attributeDefinitions.code}` } });
      const [row] = await tx.select({ id: attributeDefinitions.id }).from(attributeDefinitions).where(and(eq(attributeDefinitions.organisationId, organisationId), eq(attributeDefinitions.code, a.code)));
      for (const path of a.categories) if (idByPath.has(path)) await tx.insert(categoryAttributes).values({ organisationId, categoryId: idByPath.get(path)!, attributeId: row.id }).onConflictDoUpdate({ target: [categoryAttributes.categoryId, categoryAttributes.attributeId], set: { categoryId: sql`${categoryAttributes.categoryId}` } });
    }
    // Place imported products: the first leaf category (in menu order) whose collection holds the product.
    // Products already placed are left alone; the rest show under "Needs a category" in the back office.
    let placed = 0;
    for (const n of categoryTree()) {
      for (const handle of n.collectionHandles) {
        const r = await tx.execute(sql`
          update products p set category_id = ${idByPath.get(n.path)!}
          where p.organisation_id = ${organisationId} and p.category_id is null
            and p.id in (select cp.product_id from collection_products cp join collections c on c.id = cp.collection_id where c.handle = ${handle})`);
        placed += affectedRows(r);
      }
    }
    await ensureStockItems(tx, organisationId);
    // The Branditall warehouse as a supplier (SUP-WMS, kind wms): purchase orders to it are replenishment orders
    await ensureWmsSupplier(tx, organisationId);
    const [unplaced] = rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from products where organisation_id = ${organisationId} and category_id is null`));
    console.log(`Categories: ${idByPath.size}, attributes: ${ATTRIBUTES.length}, products placed now: ${placed}, still to place: ${unplaced.n}`);

    // Till devices registered before tills existed (M3) get their till code
    await tx.execute(sql`
      insert into tills (organisation_id, location_id, device_id, code, name)
      select d.organisation_id, d.location_id, d.id, concat(l.code, '-T', (row_number() over (order by d.id)
               + (select count(*) from tills t where t.organisation_id = d.organisation_id))::text), d.name
      from devices d join locations l on l.id = d.location_id
      where d.organisation_id = ${organisationId} and d.type = 'till' and d.status = 'active'
        and not exists (select 1 from tills t where t.device_id = d.id)`);

    if (withStaff) {
      for (const t of TEST_STAFF) {
        const [existing] = await tx.select({ id: staff.id, pinLookup: staff.pinLookup }).from(staff).where(and(eq(staff.organisationId, organisationId), eq(staff.email, t.email)));
        if (existing) {
          // Accounts seeded before M3 get the PIN lookup and offline copy
          if (!existing.pinLookup) await tx.update(staff).set(await pinFields(t.pin, organisationId)).where(eq(staff.id, existing.id));
          continue;
        }
        const { number: code } = await allocate(tx, organisationId, 'staff');
        const [s] = await tx.insert(staff).values({
          organisationId, code, name: t.name, email: t.email,
          passwordHash: await hashSecret(t.password), ...(await pinFields(t.pin, organisationId)),
          totpSecret: encrypt(newTotpSecret()), totpEnabledAt: new Date(),
        }).returning();
        await tx.insert(staffRoles).values({ organisationId, staffId: s.id, roleId: roleId.get(t.role)!, locationId: null });
        console.log(`Test staff: ${code} ${t.email} (${t.role})`);
      }
    }
  });
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
