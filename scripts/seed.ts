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
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import postgres from 'postgres';
import * as schema from '../lib/db/schema';
import { PERMISSIONS, ROLE_NAMES, ROLES, cell, effectOf, type RoleKey } from '../lib/permissions/matrix';
import { SETTINGS, SETTING_KEYS } from '../lib/settings/defaults';
import { allocate } from '../lib/numbering';
import { encrypt } from '../lib/crypto';
import { hashSecret, newTotpSecret } from '../modules/identity/passwords';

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
  const url = staging ? process.env.STAGING_MIGRATION_DATABASE_URL : process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Database URL not set (see .env.local)');
  const organisationId = Number(process.env.ORGANISATION_ID ?? 1);
  const client = postgres(url, { max: 1 });
  const db = drizzle(client, { schema });
  const { locations, currencies, settings, roles, rolePermissions, staff, staffRoles } = schema;

  await db.transaction(async (tx) => {
    // Location and currencies (brief A7: one location, the shop; USD base)
    await tx.insert(locations).values({ organisationId, code: 'DIL-01', name: 'Mr. Loriku Dili', type: 'shop', timezone: 'Asia/Dili' }).onConflictDoNothing();
    await tx.insert(currencies).values([
      { organisationId, code: 'USD', name: 'US dollar' },
      { organisationId, code: 'EUR', name: 'Euro' },
      { organisationId, code: 'AUD', name: 'Australian dollar' },
    ]).onConflictDoNothing();

    // Settings defaults; never overwrite a value someone has changed
    await tx.insert(settings).values(SETTING_KEYS.map((key) => ({ organisationId, key, value: SETTINGS[key].default as object }))).onConflictDoNothing();

    // Roles, then the matrix re-synced for each role
    for (const key of ROLES) {
      await tx.insert(roles).values({ organisationId, key, nameEn: ROLE_NAMES[key].en, nameTet: ROLE_NAMES[key].tet })
        .onConflictDoUpdate({ target: [roles.organisationId, roles.key], set: { nameEn: ROLE_NAMES[key].en, nameTet: ROLE_NAMES[key].tet } });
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

    if (withStaff) {
      for (const t of TEST_STAFF) {
        const [existing] = await tx.select({ id: staff.id }).from(staff).where(and(eq(staff.organisationId, organisationId), eq(staff.email, t.email)));
        if (existing) continue;
        const { number: code } = await allocate(tx, organisationId, 'staff');
        const [s] = await tx.insert(staff).values({
          organisationId, code, name: t.name, email: t.email, language: 'en',
          passwordHash: await hashSecret(t.password), pinHash: await hashSecret(t.pin),
          totpSecret: encrypt(newTotpSecret()), totpEnabledAt: new Date(),
        }).returning();
        await tx.insert(staffRoles).values({ organisationId, staffId: s.id, roleId: roleId.get(t.role)!, locationId: null });
        console.log(`Test staff: ${code} ${t.email} (${t.role})`);
      }
    }
  });
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
