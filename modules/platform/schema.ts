import { sql } from 'drizzle-orm';
import { bigint, boolean, date, datetime, decimal, json, mysqlTable, primaryKey, smallint, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Platform: organisations, locations, settings, currencies, exchange rates and numbering sequences.
// Every row carries organisation_id (brief A4.7), enforced by row-level security (see migrations).

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const organisations = mysqlTable('organisations', {
  id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
  code: varchar('code', { length: 20 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const locations = mysqlTable(
  'locations',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // {town}-{2 digits}, e.g. DIL-01
    name: varchar('name', { length: 255 }).notNull(),
    type: varchar('type', { length: 20 }).notNull().default('shop'), // shop | warehouse
    address: text('address'),
    phone: varchar('phone', { length: 40 }),
    timezone: varchar('timezone', { length: 64 }).notNull().default('Asia/Dili'),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('locations_org_code_unique').on(t.organisationId, t.code)],
);

/** One row per setting key; values are JSON so each setting keeps its own shape (validated in code). */
export const settings = mysqlTable(
  'settings',
  {
    organisationId: orgId(),
    key: varchar('key', { length: 100 }).notNull(),
    value: json('value').notNull(),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedBy: bigint('updated_by', { mode: 'number' }),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.key] })],
);

export const currencies = mysqlTable(
  'currencies',
  {
    organisationId: orgId(),
    code: varchar('code', { length: 3 }).notNull(), // ISO 4217
    name: varchar('name', { length: 100 }).notNull(),
    minorUnits: smallint('minor_units').notNull().default(2),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.code] })],
);

/** Dated rates to USD, entered by the Accountant or Owner from the bank's rate (brief A7 default). */
export const exchangeRates = mysqlTable(
  'exchange_rates',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    currency: varchar('currency', { length: 3 }).notNull(),
    rateToUsd: decimal('rate_to_usd', { precision: 18, scale: 8 }).notNull(),
    rateDate: date('rate_date', { mode: 'string' }).notNull(),
    enteredBy: bigint('entered_by', { mode: 'number' }),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('exchange_rates_org_currency_date_unique').on(t.organisationId, t.currency, t.rateDate)],
);

/**
 * Counters behind document numbers (lib/numbering). One row per series and scope, e.g.
 * ('invoice', '2026') or ('till_sale', 'DIL-01-T1:26'). Allocation locks the row inside the caller's
 * transaction, so a rolled-back document gives its number back and invoice series stay gap-free.
 */
export const numberSequences = mysqlTable(
  'number_sequences',
  {
    organisationId: orgId(),
    series: varchar('series', { length: 40 }).notNull(),
    scope: varchar('scope', { length: 40 }).notNull(),
    nextValue: bigint('next_value', { mode: 'number' }).notNull().default(1),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.series, t.scope] })],
);

export type Organisation = typeof organisations.$inferSelect;
export type Location = typeof locations.$inferSelect;
