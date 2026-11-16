import { sql } from 'drizzle-orm';
import { bigint, datetime, index, json, mysqlTable, varchar } from 'drizzle-orm/mysql-core';

/**
 * Audit log (spec section 4). Append-only: the application role may only INSERT and SELECT, and a
 * trigger rejects UPDATE and DELETE for everyone (see migration 0001). Kept indefinitely.
 */
export const auditEvents = mysqlTable(
  'audit_events',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }),
    actorStaffId: bigint('actor_staff_id', { mode: 'number' }),
    approverStaffId: bigint('approver_staff_id', { mode: 'number' }),
    action: varchar('action', { length: 80 }).notNull(), // e.g. auth.sign_in, staff.create, role.assign
    entityType: varchar('entity_type', { length: 60 }),
    entityId: varchar('entity_id', { length: 60 }),
    before: json('before'),
    after: json('after'),
    deviceId: bigint('device_id', { mode: 'number' }),
    ip: varchar('ip', { length: 64 }),
    createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('audit_events_org_time_idx').on(t.organisationId, t.createdAt), index('audit_events_entity_idx').on(t.entityType, t.entityId)],
);
