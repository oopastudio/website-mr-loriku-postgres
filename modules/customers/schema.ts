import { sql } from 'drizzle-orm';
import { bigint, boolean, date, datetime, index, int, json, mysqlTable, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Business and reseller accounts (spec section 2 "Company") with what phase 2 needs from them: payment
// terms, credit limit and credit hold. Customer invoices, credit notes, payments and their allocation
// (spec section 12 "Customer invoices and payments"). The portal, price lists and individual customers
// arrive with M6 and extend these tables.

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const companies = mysqlTable(
  'companies',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // B-0001 or RS-0001
    name: varchar('name', { length: 200 }).notNull(),
    type: varchar('type', { length: 10 }).notNull().default('business'), // business | reseller | school
    status: varchar('status', { length: 12 }).notNull().default('approved'), // applied | approved | declined | suspended
    phone: varchar('phone', { length: 40 }),
    email: varchar('email', { length: 200 }),
    address: text('address'),
    taxNumber: varchar('tax_number', { length: 40 }),
    paymentTermsDays: int('payment_terms_days').notNull().default(30),
    creditLimitCents: bigint('credit_limit_cents', { mode: 'number' }).notNull().default(0), // 0 = no terms
    onHold: boolean('on_hold').notNull().default(false),
    holdReason: varchar('hold_reason', { length: 200 }),
    heldAt: ts('held_at'),
    releasedBy: bigint('released_by', { mode: 'number' }),
    releasedAt: ts('released_at'),
    holdOverrideUntil: date('hold_override_until', { mode: 'string' }), // a release lasts until this day
    priceListId: bigint('price_list_id', { mode: 'number' }), // company price list (M6)
    showPricesOnDockets: boolean('show_prices_on_dockets').notNull().default(false),
    invoicePer: varchar('invoice_per', { length: 8 }).notNull().default('order'), // order | docket
    joinCode: varchar('join_code', { length: 20 }), // unused since the school storefront was removed; dropped by a later migration
    language: varchar('language', { length: 3 }).notNull().default('tet'),
    expectedVolume: varchar('expected_volume', { length: 100 }), // from the application
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('companies_org_code_unique').on(t.organisationId, t.code)],
);

/** Gap-free numbered (INV-2026-00042). Amounts in US cents. */
export const invoices = mysqlTable(
  'invoices',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    orderId: bigint('order_id', { mode: 'number' }),
    docketIds: json('docket_ids').$type<number[]>().notNull().default([]), // the dockets this invoice covers
    customerPo: varchar('customer_po', { length: 60 }), // the business's own PO number
    issuedOn: date('issued_on', { mode: 'string' }).notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    subtotalCents: bigint('subtotal_cents', { mode: 'number' }).notNull(),
    taxCents: bigint('tax_cents', { mode: 'number' }).notNull().default(0),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
    paidCents: bigint('paid_cents', { mode: 'number' }).notNull().default(0), // payments and credit notes allocated
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | part_paid | paid | void
    note: text('note'),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('invoices_org_number_unique').on(t.organisationId, t.number), index('invoices_company_idx').on(t.companyId, t.status), index('invoices_due_idx').on(t.status, t.dueOn)],
);

export const invoiceLines = mysqlTable(
  'invoice_lines',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    invoiceId: bigint('invoice_id', { mode: 'number' }).notNull(),
    description: varchar('description', { length: 300 }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }),
    lotCode: varchar('lot_code', { length: 40 }), // invoices print lot numbers (spec section 12)
    quantity: int('quantity').notNull(),
    unitPriceCents: int('unit_price_cents').notNull(),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull(),
  },
  (t) => [index('invoice_lines_invoice_idx').on(t.invoiceId)],
);

/** Gap-free numbered (CN-2026-00003). Reduces what the company owes; allocated to invoices. */
export const creditNotes = mysqlTable(
  'credit_notes',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(),
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    invoiceId: bigint('invoice_id', { mode: 'number' }),
    issuedOn: date('issued_on', { mode: 'string' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    allocatedCents: bigint('allocated_cents', { mode: 'number' }).notNull().default(0),
    reason: text('reason').notNull(),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('credit_notes_org_number_unique').on(t.organisationId, t.number)],
);

/** Money received from a company on account (separate from till payments against an order). */
export const customerPayments = mysqlTable(
  'customer_payments',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // RCPT-2026-00011 (gap-free receipt series)
    companyId: bigint('company_id', { mode: 'number' }).notNull(),
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    method: varchar('method', { length: 20 }).notNull(), // cash | bank_transfer | ...
    reference: varchar('reference', { length: 100 }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    allocatedCents: bigint('allocated_cents', { mode: 'number' }).notNull().default(0),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('customer_payments_org_number_unique').on(t.organisationId, t.number)],
);

export const customerAllocations = mysqlTable(
  'customer_allocations',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    invoiceId: bigint('invoice_id', { mode: 'number' }).notNull(),
    paymentId: bigint('payment_id', { mode: 'number' }),
    creditNoteId: bigint('credit_note_id', { mode: 'number' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [index('customer_allocations_invoice_idx').on(t.invoiceId)],
);

export type Company = typeof companies.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
