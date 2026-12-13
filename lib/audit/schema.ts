import { bigint, bigserial, timestamp, index, jsonb, pgTable, varchar } from 'drizzle-orm/pg-core';

/**
 * Audit log (spec section 4). Append-only: the application role may only INSERT and SELECT, and a
 * trigger rejects UPDATE and DELETE for everyone (see migration 0001). Kept indefinitely.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }),
    actorStaffId: bigint('actor_staff_id', { mode: 'number' }),
    approverStaffId: bigint('approver_staff_id', { mode: 'number' }),
    action: varchar('action', { length: 80 }).notNull(), // e.g. auth.sign_in, staff.create, role.assign
    entityType: varchar('entity_type', { length: 60 }),
    entityId: varchar('entity_id', { length: 60 }),
    before: jsonb('before'),
    after: jsonb('after'),
    deviceId: bigint('device_id', { mode: 'number' }),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { mode: 'date', precision: 3, withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_events_org_time_idx').on(t.organisationId, t.createdAt), index('audit_events_entity_idx').on(t.entityType, t.entityId),
    index('audit_events_action_idx').on(t.action)], // the audit page's action filter (pre-production test 13 Dec 2026, finding 27)
);
