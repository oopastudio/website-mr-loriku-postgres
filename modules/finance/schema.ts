import { bigint, bigserial, date, index, integer, pgTable, primaryKey, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

// Finance, phase 1 (spec section 12): bank transfer matching and the period lock. Plus a record of the
// end-of-day summaries sent, so each day is sent once.

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const bankImports = pgTable('bank_imports', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  account: varchar('account', { length: 60 }).notNull(), // e.g. BNCTL, Mandiri
  fileName: varchar('file_name', { length: 255 }).notNull(),
  lines: integer('lines').notNull(),
  newLines: integer('new_lines').notNull(),
  matched: integer('matched').notNull().default(0),
  importedBy: bigint('imported_by', { mode: 'number' }).notNull(),
  importedAt: ts('imported_at').notNull().defaultNow(),
});

/** One credit on the bank statement. The same line imported twice is recognised by its hash. */
export const bankLines = pgTable(
  'bank_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    importId: bigint('import_id', { mode: 'number' }).notNull(),
    account: varchar('account', { length: 60 }).notNull(),
    lineHash: varchar('line_hash', { length: 64 }).notNull(),
    postedOn: date('posted_on', { mode: 'string' }).notNull(),
    description: text('description').notNull(),
    reference: varchar('reference', { length: 200 }),
    amountCents: integer('amount_cents').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('unmatched'), // unmatched | matched | ignored
    paymentId: bigint('payment_id', { mode: 'number' }),
    matchedBy: bigint('matched_by', { mode: 'number' }), // null when matched automatically
    matchedAt: ts('matched_at'),
    note: text('note'),
  },
  (t) => [unique('bank_lines_hash_unique').on(t.organisationId, t.lineHash), index('bank_lines_status_idx').on(t.status, t.postedOn)],
);

/** A closed month: nothing dated in it can be written or changed (enforced by the database). */
export const periodLocks = pgTable(
  'period_locks',
  {
    organisationId: orgId(),
    period: varchar('period', { length: 7 }).notNull(), // YYYY-MM, in Dili time
    status: varchar('status', { length: 10 }).notNull().default('closed'), // closed | reopened
    closedBy: bigint('closed_by', { mode: 'number' }).notNull(),
    closedAt: ts('closed_at').notNull().defaultNow(),
    reopenedBy: bigint('reopened_by', { mode: 'number' }),
    reopenedAt: ts('reopened_at'),
    reopenReason: text('reopen_reason'),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.period] })],
);

export const dailyRuns = pgTable(
  'daily_runs',
  {
    organisationId: orgId(),
    job: varchar('job', { length: 30 }).notNull(), // end_of_day | alerts
    day: date('day', { mode: 'string' }).notNull(),
    ranAt: ts('ran_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.job, t.day] })],
);
