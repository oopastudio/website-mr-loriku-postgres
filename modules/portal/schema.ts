import { sql } from 'drizzle-orm';
import { bigint, boolean, datetime, index, int, json, mysqlTable, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Customer identity and the portal (spec section 5): customer accounts (individual by email and one-time
// code by email; business, reseller and school users by email and password), their sessions (a separate realm from
// staff sessions: a customer cookie never reaches a back-office route), company users with roles and
// approval limits, addresses and branches, price lists and reseller quantity breaks, school storefront
// items, and consent records (email opt-in, cookies).

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const customerAccounts = mysqlTable(
  'customer_accounts',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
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
    storeCreditCents: int('store_credit_cents').notNull().default(0), // balance; the ledger is store_credit_entries
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    lastSignInAt: ts('last_sign_in_at'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [unique('customer_accounts_code_unique').on(t.organisationId, t.code), unique('customer_accounts_phone_unique').on(t.organisationId, t.phone), unique('customer_accounts_email_unique').on(t.organisationId, t.email)],
);

export const customerSessions = mysqlTable(
  'customer_sessions',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    lastSeenAt: ts('last_seen_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('customer_sessions_account_idx').on(t.accountId)],
);

/** One-time sign-in codes sent by email; only the hash is kept. */
export const otpCodes = mysqlTable(
  'otp_codes',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    email: varchar('email', { length: 200 }).notNull(),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    purpose: varchar('purpose', { length: 12 }).notNull().default('sign_in'),
    attempts: int('attempts').notNull().default(0),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    ip: varchar('ip', { length: 64 }),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('otp_codes_email_idx').on(t.organisationId, t.email, t.createdAt)],
);

export const companyUsers = mysqlTable(
  'company_users',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    accountId: bigint('account_id', { mode: 'number' }).notNull(),
    role: varchar('role', { length: 12 }).notNull().default('buyer'), // buyer_admin | buyer | viewer
    approvalLimitCents: int('approval_limit_cents'), // null = no limit (buyer admin)
    addressIds: json('address_ids').$type<number[]>(), // limited to these branches when set
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('company_users_unique').on(t.organisationId, t.companyId, t.accountId)],
);

export const companyAddresses = mysqlTable(
  'company_addresses',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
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

export const priceLists = mysqlTable('price_lists', {
  id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
  organisationId: orgId(),
  name: varchar('name', { length: 100 }).notNull(),
  kind: varchar('kind', { length: 12 }).notNull().default('company'), // company | reseller | school
  active: boolean('active').notNull().default(true),
});

/** A price for a variant on a list, optionally from a minimum quantity (reseller quantity breaks). */
export const priceListItems = mysqlTable(
  'price_list_items',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    priceListId: bigint('price_list_id', { mode: 'number' }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }).notNull(),
    minQty: int('min_qty').notNull().default(1),
    priceCents: int('price_cents').notNull(),
  },
  (t) => [unique('price_list_items_unique').on(t.organisationId, t.priceListId, t.variantId, t.minQty)],
);

/** Left from the school storefront (removed 12 Nov 2026); unused, kept until a reviewed migration drops it. */
export const schoolItems = mysqlTable(
  'school_items',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }).notNull(),
    priceCents: int('price_cents').notNull(),
    nameMaxChars: int('name_max_chars'), // personalisation allowed when set
    service: varchar('service', { length: 20 }), // embroidery | printing, when names are added
    active: boolean('active').notNull().default(true),
  },
  (t) => [unique('school_items_unique').on(t.organisationId, t.companyId, t.variantId)],
);

/** Consent records (spec section 8 privacy): Email opt-in and cookie choices, append-only. */
export const consents = mysqlTable(
  'consents',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }),
    phone: varchar('phone', { length: 30 }),
    visitorId: varchar('visitor_id', { length: 64 }), // cookie consent without an account
    kind: varchar('kind', { length: 20 }).notNull(), // email | cookies_analytics
    granted: boolean('granted').notNull(),
    source: varchar('source', { length: 40 }).notNull(), // checkout | portal | till | banner
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('consents_account_idx').on(t.accountId, t.kind)],
);

export type CustomerAccount = typeof customerAccounts.$inferSelect;
export type CompanyUser = typeof companyUsers.$inferSelect;

/** Saved items (heart buttons) kept with the account, so they follow the customer to any device.
 * One row per account; `items` is the same list the browser keeps (newest first, at most 60). */
export const savedLists = mysqlTable('saved_lists', {
  accountId: bigint('account_id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  items: json('items').$type<{ handle: string; title: string; url: string; image: string; price: string }[]>().notNull(),
  updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

/**
 * Special prices: a price for one product (every size and colour) for one company or a whole group of accounts
 * (business, reseller). Every proposal stays as a row, so the table is also the history: pending (Sales Staff
 * proposed, waiting for a Manager or Owner), active (the price in use), rejected, replaced (a newer price took over)
 * or removed. `priceCents` null on a proposal means "remove the special price".
 */
export const specialPrices = mysqlTable(
  'special_prices',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    companyId: bigint('company_id', { mode: 'number' }), // set for one company
    groupType: varchar('group_type', { length: 12 }), // business | reseller, for a whole group
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    priceCents: int('price_cents'),
    previousCents: int('previous_cents'), // the special price before this one (null: none)
    status: varchar('status', { length: 12 }).notNull(), // pending | active | rejected | replaced | removed
    reason: text('reason'),
    proposedBy: bigint('proposed_by', { mode: 'number' }).notNull(),
    proposedAt: ts('proposed_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    decidedBy: bigint('decided_by', { mode: 'number' }),
    decidedAt: ts('decided_at'),
    note: text('note'),
  },
  (t) => [index('special_prices_target_idx').on(t.organisationId, t.productId, t.status), index('special_prices_company_idx').on(t.companyId)],
);

// (Han, 4 Dec 2026) Logos saved on a customer's account (their company's, for company users): uploaded by the
// customer, saved from an order, or added by staff for logos already digitised. `setUpAt` is set by staff once the
// logo is digitised; from then on orders using it pay no setup fee. Removed logos keep their row (removedAt).
export const customerLogos = mysqlTable(
  'customer_logos',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }), // a personal account's logo
    companyId: bigint('company_id', { mode: 'number' }), // a company's logo, shared by its users
    name: varchar('name', { length: 80 }).notNull(),
    file: varchar('file', { length: 80 }).notNull(), // <uuid>.png in the embroidery logo store
    addedBy: varchar('added_by', { length: 10 }).notNull(), // customer | order | staff
    staffId: bigint('staff_id', { mode: 'number' }), // who added it, for staff
    setUpAt: ts('set_up_at'),
    setUpBy: bigint('set_up_by', { mode: 'number' }),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    removedAt: ts('removed_at'),
  },
  (t) => [index('customer_logos_account_idx').on(t.organisationId, t.accountId), index('customer_logos_company_idx').on(t.organisationId, t.companyId)],
);
