import { bigint, bigserial, index, jsonb, pgTable, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

// What visitors send through the public site's simple forms (pre-production test 13 Dec 2026, findings 1 and 15):
// contact-form messages (also emailed to the shop through the outbox) and newsletter sign-ups, kept here until
// Mailchimp is connected so none are lost. Staff export the sign-ups as CSV (/staff/newsletter/export).

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const contactMessages = pgTable(
  'contact_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    name: varchar('name', { length: 150 }),
    email: varchar('email', { length: 200 }).notNull(),
    phone: varchar('phone', { length: 40 }),
    body: text('body').notNull(),
    fields: jsonb('fields'), // every field the form sent, in order (the theme adds custom labels)
    ip: varchar('ip', { length: 64 }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('contact_messages_org_created_idx').on(t.organisationId, t.createdAt)],
);

export const newsletterSignups = pgTable(
  'newsletter_signups',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    email: varchar('email', { length: 200 }).notNull(), // lower case
    tags: varchar('tags', { length: 500 }).notNull().default(''), // comma-separated, e.g. newsletter,footer
    source: varchar('source', { length: 40 }), // the form first used: footer | newsletter-popup | after-form ...
    consentAt: ts('consent_at').notNull().defaultNow(), // when they asked to join (first time)
    ip: varchar('ip', { length: 64 }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [unique('newsletter_signups_email_unique').on(t.organisationId, t.email)],
);
