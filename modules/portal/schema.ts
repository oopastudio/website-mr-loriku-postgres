import { bigint, bigserial, boolean, index, integer, jsonb, pgTable, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

// Customer identity and the portal (spec section 5): customer accounts (individual by email and one-time
// code by email; business, reseller and school users by email and password), their sessions (a separate realm from
// staff sessions: a customer cookie never reaches a back-office route), company users with roles and
// approval limits, addresses and branches, price lists and reseller quantity breaks, school storefront
// items, and consent records (email opt-in, cookies).

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const customerAccounts = pgTable(
  'customer_accounts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // C-000123
    type: varchar('type', { length: 12 }).notNull().default('individual'), // individual | business | reseller | school
    name: varchar('name', { length: 200 }).notNull(),
    phone: varchar('phone', { length: 30 }), // E.164, unique when present
    email: varchar('email', { length: 200 }), // lower case, unique when present
    passwordHash: text('password_hash'),
    totpSecret: text('totp_secret'), // encrypted; optional two-factor for business users
    language: varchar('language', { length: 3 }).notNull().default('tet'),
    status: varchar('status', { length: 12 }).notNull().default('active'), // active | pending | suspended | deleted
    schoolId: bigint('school_id', { mode: 'number' }), // unused since the school storefront was removed; dropped by a later migration
    emailOptIn: boolean('email_opt_in').notNull().default(false),
    storeCreditCents: integer('store_credit_cents').notNull().default(0), // balance; the ledger is store_credit_entries
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSignInAt: ts('last_sign_in_at'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [unique('customer_accounts_code_unique').on(t.organisationId, t.code), unique('customer_accounts_phone_unique').on(t.organisationId, t.phone), unique('customer_accounts_email_unique').on(t.organisationId, t.email)],
);

export const customerSessions = pgTable(
  'customer_sessions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('customer_sessions_account_idx').on(t.accountId)],
);

/** One-time sign-in codes sent by email; only the hash is kept. */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    email: varchar('email', { length: 200 }).notNull(),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    purpose: varchar('purpose', { length: 12 }).notNull().default('sign_in'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    ip: varchar('ip', { length: 64 }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('otp_codes_email_idx').on(t.organisationId, t.email, t.createdAt)],
);

export const companyUsers = pgTable(
  'company_users',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    accountId: bigint('account_id', { mode: 'number' }).notNull(),
    role: varchar('role', { length: 12 }).notNull().default('buyer'), // buyer_admin | buyer | viewer
    approvalLimitCents: integer('approval_limit_cents'), // null = no limit (buyer admin)
    addressIds: jsonb('address_ids').$type<number[]>(), // limited to these branches when set
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('company_users_unique').on(t.organisationId, t.companyId, t.accountId)],
);

export const companyAddresses = pgTable(
  'company_addresses',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }), // a branch of a company
    accountId: bigint('account_id', { mode: 'number' }), // or an individual's saved address
    label: varchar('label', { length: 100 }).notNull(), // e.g. Head office, Baucau branch
    address: text('address').notNull(),
    area: varchar('area', { length: 100 }), // matched to a delivery zone
    contactName: varchar('contact_name', { length: 200 }),
    contactPhone: varchar('contact_phone', { length: 30 }),
    active: boolean('active').notNull().default(true),
  },
  (t) => [index('company_addresses_company_idx').on(t.companyId), index('company_addresses_account_idx').on(t.accountId)],
);

export const priceLists = pgTable('price_lists', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  name: varchar('name', { length: 100 }).notNull(),
  kind: varchar('kind', { length: 12 }).notNull().default('company'), // company | reseller | school
  active: boolean('active').notNull().default(true),
});

/** A price for a variant on a list, optionally from a minimum quantity (reseller quantity breaks). */
export const priceListItems = pgTable(
  'price_list_items',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    priceListId: bigint('price_list_id', { mode: 'number' }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }).notNull(),
    minQty: integer('min_qty').notNull().default(1),
    priceCents: integer('price_cents').notNull(),
  },
  (t) => [unique('price_list_items_unique').on(t.organisationId, t.priceListId, t.variantId, t.minQty)],
);

/** Left from the school storefront (removed 12 Nov 2026); unused, kept until a reviewed migration drops it. */
export const schoolItems = pgTable(
  'school_items',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }).notNull(),
    priceCents: integer('price_cents').notNull(),
    nameMaxChars: integer('name_max_chars'), // personalisation allowed when set
    service: varchar('service', { length: 20 }), // embroidery | printing, when names are added
    active: boolean('active').notNull().default(true),
  },
  (t) => [unique('school_items_unique').on(t.organisationId, t.companyId, t.variantId)],
);

/** Consent records (spec section 8 privacy): Email opt-in and cookie choices, append-only. */
export const consents = pgTable(
  'consents',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }),
    phone: varchar('phone', { length: 30 }),
    visitorId: varchar('visitor_id', { length: 64 }), // cookie consent without an account
    kind: varchar('kind', { length: 20 }).notNull(), // email | cookies_analytics
    granted: boolean('granted').notNull(),
    source: varchar('source', { length: 40 }).notNull(), // checkout | portal | till | banner
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('consents_account_idx').on(t.accountId, t.kind)],
);

export type CustomerAccount = typeof customerAccounts.$inferSelect;
export type CompanyUser = typeof companyUsers.$inferSelect;
