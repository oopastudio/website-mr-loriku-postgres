import { sql } from 'drizzle-orm';
import { bigint, datetime, json, mysqlTable, primaryKey, varchar } from 'drizzle-orm/mysql-core';

/**
 * Idempotency keys (brief A4.2). Every write accepts a key; the first request stores its result here in
 * the same transaction, and a retry with the same key and scope gets that stored result back instead of
 * running the write again. A retry whose body differs from the original is rejected.
 */
export const idempotencyKeys = mysqlTable(
  'idempotency_keys',
  {
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    scope: varchar('scope', { length: 80 }).notNull(), // e.g. staff.create, till.sale
    key: varchar('key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    response: json('response').notNull(),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.scope, t.key] })],
);
