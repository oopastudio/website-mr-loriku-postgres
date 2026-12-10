import { bigint, bigserial, timestamp, index, integer, jsonb, pgTable, text, varchar } from 'drizzle-orm/pg-core';

/**
 * Outbox and job queue (brief A4.5). Side effects (email, push, exports, accounting syncs) are
 * written here inside the same transaction as the change that causes them, so nothing is sent for a
 * change that rolled back. The worker (scripts/worker.ts) claims rows with FOR UPDATE SKIP LOCKED,
 * runs the handler for the topic and retries with backoff until max_attempts, then marks the row dead.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    topic: varchar('topic', { length: 80 }).notNull(), // e.g. email.send, report.export
    payload: jsonb('payload').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | processing | sent | dead
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(8),
    runAfter: timestamp('run_after', { mode: 'date', precision: 3, withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { mode: 'date', precision: 3, withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { mode: 'date', precision: 3, withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { mode: 'date', precision: 3, withTimezone: true }),
  },
  (t) => [index('outbox_ready_idx').on(t.status, t.runAfter)],
);
