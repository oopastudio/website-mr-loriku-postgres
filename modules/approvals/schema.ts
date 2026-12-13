import { bigint, bigserial, boolean, timestamp, index, jsonb, pgTable, text, unique, varchar } from 'drizzle-orm/pg-core';

// Approval requests and notifications (spec section 4). An approval is single-use, tied to one
// reference (e.g. a parked cart) and amount, and expires after 30 minutes or at the end of the shift.

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // APR-26-00310
    clientId: varchar('client_id', { length: 60 }), // the till's own id for the request (idempotent)
    type: varchar('type', { length: 30 }).notNull(), // discount | custom_item | void | cash_movement | stock_adjust | ...
    permission: varchar('permission', { length: 60 }).notNull(), // the matrix permission it stands in for
    requestedBy: bigint('requested_by', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }),
    tillId: bigint('till_id', { mode: 'number' }),
    cashSessionId: bigint('cash_session_id', { mode: 'number' }),
    refType: varchar('ref_type', { length: 30 }).notNull(), // cart | order | cash_session | stock_item
    refId: varchar('ref_id', { length: 60 }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }), // what is asked for
    approvedAmountCents: bigint('approved_amount_cents', { mode: 'number' }), // what was allowed (may be lower)
    details: jsonb('details').notNull(),
    reason: varchar('reason', { length: 60 }).notNull(),
    note: text('note'),
    status: varchar('status', { length: 24 }).notNull().default('pending'), // pending | approved | approved_with_changes | rejected | expired | cancelled | completed
    decidedBy: bigint('decided_by', { mode: 'number' }),
    decisionNote: text('decision_note'),
    decidedAt: ts('decided_at'),
    decidedOnTill: boolean('decided_on_till').notNull().default(false),
    expiresAt: ts('expires_at'),
    completedAt: ts('completed_at'),
    escalatedAt: ts('escalated_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('approval_requests_number_unique').on(t.organisationId, t.number),
    unique('approval_requests_client_unique').on(t.organisationId, t.clientId),
    index('approval_requests_status_idx').on(t.status, t.createdAt),
    index('approval_requests_ref_idx').on(t.refType, t.refId),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    recipientStaffId: bigint('recipient_staff_id', { mode: 'number' }).notNull(),
    type: varchar('type', { length: 40 }).notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    body: text('body'),
    href: varchar('href', { length: 300 }),
    refType: varchar('ref_type', { length: 30 }),
    refId: varchar('ref_id', { length: 60 }),
    channel: varchar('channel', { length: 20 }).notNull().default('in_app'),
    createdAt: ts('created_at').notNull().defaultNow(),
    readAt: ts('read_at'),
  },
  (t) => [
    index('notifications_recipient_idx').on(t.recipientStaffId, t.readAt, t.createdAt),
    // The bell's newest-first list, and the till's "already reported?" check (pre-production test 13 Dec 2026, findings 8, 27)
    index('notifications_recipient_id_idx').on(t.recipientStaffId, t.id),
    index('notifications_ref_idx').on(t.refType, t.refId),
  ],
);

export type ApprovalRequest = typeof approvalRequests.$inferSelect;
