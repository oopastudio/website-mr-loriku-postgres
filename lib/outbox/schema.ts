import { sql } from 'drizzle-orm';
import { bigint, datetime, index, int, json, mysqlTable, text, varchar } from 'drizzle-orm/mysql-core';

/**
 * Outbox and job queue (brief A4.5). Side effects (email, push, exports, accounting syncs) are
 * written here inside the same transaction as the change that causes them, so nothing is sent for a
 * change that rolled back. The worker (scripts/worker.ts) claims rows with FOR UPDATE SKIP LOCKED,
 * runs the handler for the topic and retries with backoff until max_attempts, then marks the row dead.
 */
export const outbox = mysqlTable(
  'outbox',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    topic: varchar('topic', { length: 80 }).notNull(), // e.g. email.send, report.export
    payload: json('payload').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | processing | sent | dead
    attempts: int('attempts').notNull().default(0),
    maxAttempts: int('max_attempts').notNull().default(8),
    runAfter: datetime('run_after', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    lockedAt: datetime('locked_at', { mode: 'date', fsp: 3 }),
    lastError: text('last_error'),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    processedAt: datetime('processed_at', { mode: 'date', fsp: 3 }),
  },
  (t) => [index('outbox_ready_idx').on(t.status, t.runAfter)],
);
