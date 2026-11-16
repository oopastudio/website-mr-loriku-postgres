import { sql } from 'drizzle-orm';
import { bigint, boolean, datetime, index, json, mysqlTable, primaryKey, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Identity and access: staff, roles, the permission matrix as data, staff role assignments per location,
// sessions, devices and sign-in attempts (for rate limiting and lockout). Spec sections 4 and 12.

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const staff = mysqlTable(
  'staff',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // EMP-{3 digits}
    name: varchar('name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }).notNull(), // stored lower-case
    passwordHash: text('password_hash').notNull(), // Argon2id
    totpSecret: text('totp_secret'), // encrypted (lib/crypto), set once two-factor is enrolled
    totpEnabledAt: ts('totp_enabled_at'),
    pinHash: text('pin_hash'), // Argon2id of the 4-digit till PIN
    // HMAC of the PIN under APP_SECRET: keeps PINs unique and lets the till find who typed it
    pinLookup: varchar('pin_lookup', { length: 64 }),
    // PBKDF2 copy the till keeps for offline unlock and offline approval (spec section 12, "Offline approval")
    pinOffline: json('pin_offline').$type<{ salt: string; iterations: number; hash: string }>(),
    language: varchar('language', { length: 3 }).notNull().default('tet'), // tet | en
    status: varchar('status', { length: 20 }).notNull().default('active'), // active | deactivated
    deactivatedAt: ts('deactivated_at'),
    lastLoginAt: ts('last_login_at'),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('staff_org_code_unique').on(t.organisationId, t.code), unique('staff_org_email_unique').on(t.organisationId, t.email), unique('staff_org_pin_unique').on(t.organisationId, t.pinLookup)],
);

export const roles = mysqlTable(
  'roles',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    key: varchar('key', { length: 40 }).notNull(), // owner | manager | cashier | sales_staff | logistics | accountant
    nameEn: varchar('name_en', { length: 100 }).notNull(),
    nameTet: varchar('name_tet', { length: 100 }).notNull(),
  },
  (t) => [unique('roles_org_key_unique').on(t.organisationId, t.key)],
);

/**
 * The permission matrix (spec section 4 + 12) stored as data, seeded from lib/permissions/matrix.ts.
 * effect: allow | approval | limited. "limited" means allowed within the constraint in `rule`
 * (for example a Manager's purchase-order limit, or the roles a Manager may manage). No row = denied.
 */
export const rolePermissions = mysqlTable(
  'role_permissions',
  {
    organisationId: orgId(),
    roleId: bigint('role_id', { mode: 'number' }).notNull(),
    permission: varchar('permission', { length: 60 }).notNull(),
    effect: varchar('effect', { length: 20 }).notNull(),
    rule: json('rule'),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })],
);

/** A staff member holds roles, each bound to one location or (location_id null) to every location. */
export const staffRoles = mysqlTable(
  'staff_roles',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    staffId: bigint('staff_id', { mode: 'number' }).notNull(),
    roleId: bigint('role_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }),
  },
  (t) => [unique('staff_roles_unique').on(t.staffId, t.roleId, t.locationId), index('staff_roles_staff_idx').on(t.staffId)],
);

/** Back-office sessions. Only a SHA-256 of the cookie token is stored. */
export const staffSessions = mysqlTable(
  'staff_sessions',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    staffId: bigint('staff_id', { mode: 'number' }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    twoFactorPassed: boolean('two_factor_passed').notNull().default(false),
    deviceId: bigint('device_id', { mode: 'number' }),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    lastSeenAt: ts('last_seen_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('staff_sessions_staff_idx').on(t.staffId)],
);

export const devices = mysqlTable(
  'devices',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // DEV-{3 digits}
    name: varchar('name', { length: 255 }).notNull(),
    type: varchar('type', { length: 20 }).notNull(), // till | tablet | computer
    locationId: bigint('location_id', { mode: 'number' }),
    status: varchar('status', { length: 20 }).notNull().default('active'), // active | revoked
    tokenHash: varchar('token_hash', { length: 64 }).unique(),
    registeredBy: bigint('registered_by', { mode: 'number' }),
    registeredAt: ts('registered_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    revokedAt: ts('revoked_at'),
    lastSeenAt: ts('last_seen_at'),
  },
  (t) => [unique('devices_org_code_unique').on(t.organisationId, t.code)],
);

/** Every sign-in, two-factor and PIN attempt, for rate limiting, lockout and alerts on repeated failures. */
export const loginAttempts = mysqlTable(
  'login_attempts',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    kind: varchar('kind', { length: 20 }).notNull(), // password | totp | pin
    identifier: varchar('identifier', { length: 255 }).notNull(), // email or staff id
    ip: varchar('ip', { length: 64 }),
    success: boolean('success').notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('login_attempts_lookup_idx').on(t.organisationId, t.kind, t.identifier, t.createdAt)],
);

export type Staff = typeof staff.$inferSelect;
export type Role = typeof roles.$inferSelect;
