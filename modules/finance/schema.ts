import { sql } from 'drizzle-orm';
import { bigint, boolean, date, datetime, index, int, mysqlTable, primaryKey, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Finance, phase 1 (spec section 12): bank transfer matching and the period lock. Plus a record of the
// end-of-day summaries sent, so each day is sent once.

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const bankImports = mysqlTable('bank_imports', {
  id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
  organisationId: orgId(),
  account: varchar('account', { length: 60 }).notNull(), // e.g. BNCTL, Mandiri
  fileName: varchar('file_name', { length: 255 }).notNull(),
  lines: int('lines').notNull(),
  newLines: int('new_lines').notNull(),
  matched: int('matched').notNull().default(0),
  importedBy: bigint('imported_by', { mode: 'number' }).notNull(),
  importedAt: ts('imported_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

/** One credit on the bank statement. The same line imported twice is recognised by its hash. */
export const bankLines = mysqlTable(
  'bank_lines',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    importId: bigint('import_id', { mode: 'number' }).notNull(),
    account: varchar('account', { length: 60 }).notNull(),
    lineHash: varchar('line_hash', { length: 64 }).notNull(),
    postedOn: date('posted_on', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    reference: varchar('reference', { length: 200 }),
    amountCents: int('amount_cents').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('unmatched'), // unmatched | matched | ignored
    paymentId: bigint('payment_id', { mode: 'number' }),
    matchedBy: bigint('matched_by', { mode: 'number' }), // null when matched automatically
    matchedAt: ts('matched_at'),
    note: text('note'),
  },
  (t) => [unique('bank_lines_hash_unique').on(t.organisationId, t.lineHash), index('bank_lines_status_idx').on(t.status, t.postedOn)],
);

/** A closed month: nothing dated in it can be written or changed (enforced by the database). */
export const periodLocks = mysqlTable(
  'period_locks',
  {
    organisationId: orgId(),
    period: varchar('period', { length: 7 }).notNull(), // YYYY-MM, in Dili time
    status: varchar('status', { length: 10 }).notNull().default('closed'), // closed | reopened
    closedBy: bigint('closed_by', { mode: 'number' }).notNull(),
    closedAt: ts('closed_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    reopenedBy: bigint('reopened_by', { mode: 'number' }),
    reopenedAt: ts('reopened_at'),
    reopenReason: text('reopen_reason'),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.period] })],
);

export const dailyRuns = mysqlTable(
  'daily_runs',
  {
    organisationId: orgId(),
    job: varchar('job', { length: 30 }).notNull(), // end_of_day | alerts
    day: date('day', { mode: 'string' }).notNull(),
    ranAt: ts('ran_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.job, t.day] })],
);

// ---- Phase 4: direct accounting connectors (spec section 8, phase 4) ----

/** One per accounting system. Tokens are encrypted (lib/crypto, APP_SECRET) before they’re stored. */
export const accountingConnectors = mysqlTable(
  'accounting_connectors',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    provider: varchar('provider', { length: 20 }).notNull(), // xero
    status: varchar('status', { length: 16 }).notNull().default('disconnected'), // disconnected | connected | error
    tenantId: varchar('tenant_id', { length: 80 }),
    tenantName: varchar('tenant_name', { length: 200 }),
    accessToken: text('access_token'), // encrypted
    refreshToken: text('refresh_token'), // encrypted
    tokenExpiresAt: ts('token_expires_at'),
    syncFrom: date('sync_from', { mode: 'string' }), // first Dili day sent; nothing earlier is synced
    autoSync: boolean('auto_sync').notNull().default(true),
    lastSyncAt: ts('last_sync_at'),
    lastError: text('last_error'),
    connectedBy: bigint('connected_by', { mode: 'number' }),
    connectedAt: ts('connected_at'),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('accounting_connectors_provider_unique').on(t.organisationId, t.provider)],
);

/**
 * One row per journal entry sent to a connector, keyed by its reference ("till 2026-11-01 DIL-01"), so
 * re-sending updates the same entry in the accounting system instead of adding a second one. `hash` is
 * the content last sent: a back-dated change in an open period makes it differ and the entry is resent.
 */
export const connectorSyncLog = mysqlTable(
  'connector_sync_log',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    connectorId: bigint('connector_id', { mode: 'number' }).notNull(),
    reference: varchar('reference', { length: 120 }).notNull(),
    journal: varchar('journal', { length: 30 }).notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('queued'), // queued | sent | failed
    hash: varchar('hash', { length: 64 }),
    externalId: varchar('external_id', { length: 80 }),
    debitCents: bigint('debit_cents', { mode: 'number' }).notNull().default(0),
    attempts: int('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: ts('sent_at'),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('connector_sync_log_reference_unique').on(t.connectorId, t.reference), index('connector_sync_log_status_idx').on(t.connectorId, t.status)],
);
