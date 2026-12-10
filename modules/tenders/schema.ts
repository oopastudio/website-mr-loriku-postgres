import { bigint, bigserial, boolean, date, timestamp, index, integer, jsonb, pgTable, text, unique, varchar } from 'drizzle-orm/pg-core';

// Tenders and projects tracker (spec section 5): who handles each tender, its document checklist, the
// company document library with expiry, shipments of imported goods with milestones, and contract
// milestones for won tenders (spec section 12).

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const tenders = pgTable(
  'tenders',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // TND-26-0007 (ours)
    reference: varchar('reference', { length: 100 }).notNull(), // the issuer's number
    title: varchar('title', { length: 300 }).notNull(),
    issuerId: bigint('issuer_id', { mode: 'number' }), // business account
    type: varchar('type', { length: 10 }).notNull().default('tender'), // tender | rfq | project
    salesOfficerId: bigint('sales_officer_id', { mode: 'number' }).notNull(),
    backupId: bigint('backup_id', { mode: 'number' }),
    deadline: ts('deadline').notNull(),
    valueCents: bigint('value_cents', { mode: 'number' }).notNull().default(0),
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | preparing | submitted | won | lost | cancelled | delivering | completed
    resultNotes: text('result_notes'),
    bidSecurityCents: integer('bid_security_cents'),
    bidSecurityReturnedOn: date('bid_security_returned_on', { mode: 'string' }),
    guaranteeExpiresOn: date('guarantee_expires_on', { mode: 'string' }), // performance guarantee
    remindersSent: jsonb('reminders_sent').$type<string[]>().notNull().default([]), // '7d', '3d', '1d', 'missing'
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('tenders_number_unique').on(t.organisationId, t.number), index('tenders_deadline_idx').on(t.deadline)],
);

export const tenderDocuments = pgTable(
  'tender_documents',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    tenderId: bigint('tender_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    required: boolean('required').notNull().default(true),
    status: varchar('status', { length: 12 }).notNull().default('missing'), // missing | in_progress | ready | submitted
    responsibleId: bigint('responsible_id', { mode: 'number' }),
    file: text('file'),
    libraryDocumentId: bigint('library_document_id', { mode: 'number' }),
    submittedAt: ts('submitted_at'),
  },
  (t) => [index('tender_documents_tender_idx').on(t.tenderId)],
);

export const companyDocuments = pgTable('company_documents', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  name: varchar('name', { length: 200 }).notNull(),
  file: text('file'),
  expiresOn: date('expires_on', { mode: 'string' }),
  warnedAt: ts('warned_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const shipments = pgTable(
  'shipments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // SHP-26-0004
    tenderId: bigint('tender_id', { mode: 'number' }),
    poId: bigint('po_id', { mode: 'number' }),
    supplierId: bigint('supplier_id', { mode: 'number' }),
    origin: varchar('origin', { length: 2 }),
    method: varchar('method', { length: 8 }).notNull().default('sea'), // sea | air | courier
    carrier: varchar('carrier', { length: 100 }),
    reference: varchar('reference', { length: 100 }), // bill of lading, air waybill, tracking number
    container: varchar('container', { length: 40 }),
    status: varchar('status', { length: 20 }).notNull().default('ordered'), // ordered | in_production | in_transit | at_port | customs_clearance | received | delivered_to_client
    eta: date('eta', { mode: 'string' }),
    dates: jsonb('dates').$type<Record<string, string>>().notNull().default({}), // milestone → date it happened
    documents: jsonb('documents').$type<{ kind: string; file: string }[]>().notNull().default([]),
    delayNote: text('delay_note'),
    overdueNotifiedOn: date('overdue_notified_on', { mode: 'string' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('shipments_number_unique').on(t.organisationId, t.number), index('shipments_tender_idx').on(t.tenderId)],
);

export const shipmentLines = pgTable('shipment_lines', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  shipmentId: bigint('shipment_id', { mode: 'number' }).notNull(),
  poLineId: bigint('po_line_id', { mode: 'number' }),
  variantId: bigint('variant_id', { mode: 'number' }),
  description: varchar('description', { length: 300 }),
  quantity: integer('quantity').notNull(),
});

/** Delivery and invoicing milestones for a won tender, linked to the docket or invoice that meets them. */
export const contractMilestones = pgTable(
  'contract_milestones',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    tenderId: bigint('tender_id', { mode: 'number' }).notNull(),
    kind: varchar('kind', { length: 10 }).notNull(), // delivery | invoice
    description: varchar('description', { length: 300 }).notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    docketId: bigint('docket_id', { mode: 'number' }),
    invoiceId: bigint('invoice_id', { mode: 'number' }),
    doneOn: date('done_on', { mode: 'string' }),
  },
  (t) => [index('contract_milestones_tender_idx').on(t.tenderId)],
);

export type Tender = typeof tenders.$inferSelect;
export type Shipment = typeof shipments.$inferSelect;
