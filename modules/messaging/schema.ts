import { bigint, bigserial, index, jsonb, pgTable, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

// WhatsApp inbox (spec section 12): conversations linked to a customer by phone, assigned to a sales rep,
// with messages in and out and internal notes; and every webhook event received, so a replayed or
// spoofed delivery is processed once only (webhook security).

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const conversations = pgTable(
  'conversations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    channel: varchar('channel', { length: 12 }).notNull().default('whatsapp'),
    phone: varchar('phone', { length: 30 }).notNull(),
    name: varchar('name', { length: 200 }),
    accountId: bigint('account_id', { mode: 'number' }),
    assignedTo: bigint('assigned_to', { mode: 'number' }),
    status: varchar('status', { length: 10 }).notNull().default('open'), // open | closed
    lastInboundAt: ts('last_inbound_at'), // free-form replies only within 24 hours of this
    lastMessageAt: ts('last_message_at').notNull().defaultNow(),
    unread: bigint('unread', { mode: 'number' }).notNull().default(0),
  },
  (t) => [unique('conversations_phone_unique').on(t.organisationId, t.channel, t.phone), index('conversations_assigned_idx').on(t.assignedTo)],
);

export const messages = pgTable(
  'messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    conversationId: bigint('conversation_id', { mode: 'number' }).notNull(),
    direction: varchar('direction', { length: 8 }).notNull(), // in | out | note
    body: text('body'),
    template: varchar('template', { length: 60 }), // approved template name for messages outside 24 hours
    attachments: jsonb('attachments').$type<{ kind: string; ref: string; name?: string }[]>().notNull().default([]),
    providerId: varchar('provider_id', { length: 120 }), // the provider's message id
    status: varchar('status', { length: 12 }).notNull().default('received'), // received | queued | sent | delivered | read | failed
    staffId: bigint('staff_id', { mode: 'number' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('messages_conversation_idx').on(t.conversationId, t.createdAt), unique('messages_provider_unique').on(t.organisationId, t.providerId)],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    provider: varchar('provider', { length: 20 }).notNull(), // whatsapp | payment
    eventId: varchar('event_id', { length: 200 }).notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
    payload: jsonb('payload').notNull(),
    processedAt: ts('processed_at'),
    error: text('error'),
  },
  (t) => [unique('webhook_events_unique').on(t.organisationId, t.provider, t.eventId)],
);
