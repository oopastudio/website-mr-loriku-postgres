import { bigint, bigserial, boolean, date, timestamp, index, integer, jsonb, pgTable, text, unique, varchar } from 'drizzle-orm/pg-core';

// Phase 3 ordering and fulfilment (spec sections 6 and 12): quotes with versions, promotions, deposit
// rules, pickup slots, delivery zones, returns and exchanges with store credit, delivery dockets with
// proof of delivery, and customisation jobs with proofs. Orders and order lines themselves live in
// modules/sales (one order model for till, portal and staff-placed orders).

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

// ---- Quotes ----

/** QT-26-00041; each change makes a new version, and only the latest sent version can be accepted. */
export const quotes = pgTable(
  'quotes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(),
    version: integer('version').notNull().default(1),
    companyId: bigint('company_id', { mode: 'number' }),
    accountId: bigint('account_id', { mode: 'number' }),
    customerName: varchar('customer_name', { length: 200 }),
    customerPhone: varchar('customer_phone', { length: 30 }),
    customerEmail: varchar('customer_email', { length: 200 }), // where the quote link goes
    status: varchar('status', { length: 12 }).notNull().default('draft'), // draft | sent | accepted | declined | expired | converted
    validUntil: date('valid_until', { mode: 'string' }).notNull(),
    termsDays: integer('terms_days'), // null = pay on order
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    discountCents: integer('discount_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    depositDueCents: integer('deposit_due_cents').notNull().default(0),
    note: text('note'),
    accessToken: varchar('access_token', { length: 64 }).notNull(), // hash of the token in the link sent by email
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
    decidedAt: ts('decided_at'),
    orderId: bigint('order_id', { mode: 'number' }),
  },
  (t) => [unique('quotes_number_version_unique').on(t.organisationId, t.number, t.version), index('quotes_company_idx').on(t.companyId)],
);

export const quoteLines = pgTable(
  'quote_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    quoteId: bigint('quote_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    variantId: bigint('variant_id', { mode: 'number' }),
    title: varchar('title', { length: 500 }).notNull(),
    sku: varchar('sku', { length: 255 }),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    service: varchar('service', { length: 20 }),
    note: text('note'),
  },
  (t) => [index('quote_lines_quote_idx').on(t.quoteId)],
);

// ---- Promotions ----

export const promotions = pgTable(
  'promotions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    name: varchar('name', { length: 120 }).notNull(),
    code: varchar('code', { length: 40 }), // null = automatic
    kind: varchar('kind', { length: 12 }).notNull(), // percent | fixed | buy_x_get_y | bundle
    value: integer('value').notNull().default(0), // percent (whole) or cents; for bundles the bundle price in cents
    buyQty: integer('buy_qty'), // buy X ...
    getQty: integer('get_qty'), // ... get Y free (cheapest)
    scope: jsonb('scope').$type<{ categoryIds?: number[]; collectionIds?: number[]; variantIds?: number[]; accountTypes?: string[] }>().notNull().default({}),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    minSpendCents: integer('min_spend_cents').notNull().default(0),
    usageLimit: integer('usage_limit'), // in total
    perCustomerLimit: integer('per_customer_limit'),
    stackable: boolean('stackable').notNull().default(false),
    channels: jsonb('channels').$type<string[]>().notNull().default(['till', 'portal']),
    active: boolean('active').notNull().default(true),
    used: integer('used').notNull().default(0),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('promotions_code_unique').on(t.organisationId, t.code)],
);

export const promotionRedemptions = pgTable(
  'promotion_redemptions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    promotionId: bigint('promotion_id', { mode: 'number' }).notNull(),
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    accountId: bigint('account_id', { mode: 'number' }),
    phone: varchar('phone', { length: 30 }),
    discountCents: integer('discount_cents').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('promotion_redemptions_unique').on(t.organisationId, t.promotionId, t.orderId), index('promotion_redemptions_account_idx').on(t.promotionId, t.accountId)],
);

// ---- Deposits, pickup slots, delivery zones ----

/** The first matching rule (lowest position) by account type and order value band applies. */
export const depositRules = pgTable('deposit_rules', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  position: integer('position').notNull(),
  accountType: varchar('account_type', { length: 12 }).notNull().default('any'), // any | individual | business | reseller | school
  minCents: integer('min_cents').notNull().default(0),
  maxCents: integer('max_cents'), // null = no upper bound
  kind: varchar('kind', { length: 8 }).notNull(), // none | percent | fixed
  value: integer('value').notNull().default(0), // percent or cents
});

export const pickupSlots = pgTable(
  'pickup_slots',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    capacity: integer('capacity').notNull(),
    booked: integer('booked').notNull().default(0),
  },
  (t) => [unique('pickup_slots_unique').on(t.organisationId, t.locationId, t.startsAt)],
);

export const deliveryZones = pgTable('delivery_zones', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  name: varchar('name', { length: 100 }).notNull(),
  areas: jsonb('areas').$type<string[]>().notNull().default([]), // suburbs or towns matched against the address
  feeCents: integer('fee_cents').notNull().default(0),
  freeFromCents: integer('free_from_cents'), // free delivery from this order value
  days: jsonb('days').$type<number[]>().notNull().default([1, 2, 3, 4, 5, 6]), // ISO weekdays it runs
  active: boolean('active').notNull().default(true),
});

// ---- Returns and store credit ----

export const returns = pgTable(
  'returns',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // RET-26-00012
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('requested'), // requested | open | closed | declined | cancelled
    source: varchar('source', { length: 12 }).notNull(), // till | portal | back_office | docket
    refundTo: varchar('refund_to', { length: 16 }).notNull().default('original'), // original | store_credit | exchange
    refundCents: integer('refund_cents').notNull().default(0),
    exchangeOrderId: bigint('exchange_order_id', { mode: 'number' }),
    approvalId: bigint('approval_id', { mode: 'number' }),
    docketId: bigint('docket_id', { mode: 'number' }),
    note: text('note'),
    requestedBy: bigint('requested_by', { mode: 'number' }), // staff, or null when the customer asked in the portal
    accountId: bigint('account_id', { mode: 'number' }),
    decidedBy: bigint('decided_by', { mode: 'number' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    closedAt: ts('closed_at'),
  },
  (t) => [unique('returns_number_unique').on(t.organisationId, t.number), index('returns_order_idx').on(t.orderId)],
);

export const returnLines = pgTable(
  'return_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    returnId: bigint('return_id', { mode: 'number' }).notNull(),
    orderLineId: bigint('order_line_id', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    reason: varchar('reason', { length: 16 }).notNull(), // change_of_mind | wrong_size | wrong_item | faulty | warranty
    disposition: varchar('disposition', { length: 10 }), // restocked | damaged | missing (set when completed)
    lotId: bigint('lot_id', { mode: 'number' }), // faulty returns are linked to their lot
    refundCents: integer('refund_cents').notNull().default(0),
    rtsId: bigint('rts_id', { mode: 'number' }), // added to a return to supplier
  },
  (t) => [index('return_lines_return_idx').on(t.returnId)],
);

/** Store credit ledger: the account's balance is the sum; liability for the report. */
export const storeCreditEntries = pgTable(
  'store_credit_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    accountId: bigint('account_id', { mode: 'number' }).notNull(),
    amountCents: integer('amount_cents').notNull(), // + issued, − spent
    reason: varchar('reason', { length: 20 }).notNull(), // return | spent | adjustment
    refType: varchar('ref_type', { length: 20 }),
    refId: varchar('ref_id', { length: 40 }),
    staffId: bigint('staff_id', { mode: 'number' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('store_credit_account_idx').on(t.accountId)],
);

// ---- Delivery dockets ----

export const deliveryDockets = pgTable(
  'delivery_dockets',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // DN-26-00102
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    companyId: bigint('company_id', { mode: 'number' }),
    addressId: bigint('address_id', { mode: 'number' }),
    deliveryAddress: text('delivery_address'),
    clientPo: varchar('client_po', { length: 60 }),
    tenderId: bigint('tender_id', { mode: 'number' }),
    status: varchar('status', { length: 30 }).notNull().default('draft'), // draft | dispatched | delivered | delivered_with_exceptions | cancelled
    packages: integer('packages').notNull().default(1),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    dispatchedBy: bigint('dispatched_by', { mode: 'number' }),
    vehicle: varchar('vehicle', { length: 60 }),
    dispatchedAt: ts('dispatched_at'),
    deliveredAt: ts('delivered_at'), // when it was signed, as recorded on the device
    recordedBy: bigint('recorded_by', { mode: 'number' }),
    receivedByName: varchar('received_by_name', { length: 200 }),
    signature: text('signature'), // SVG path or PNG data URL from the on-screen pad
    photos: jsonb('photos').$type<string[]>().notNull().default([]),
    condition: varchar('condition', { length: 12 }), // all_correct | short | damaged
    notes: text('notes'),
    clientId: varchar('client_id', { length: 64 }), // idempotency key from the offline device
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('dockets_number_unique').on(t.organisationId, t.number), index('dockets_order_idx').on(t.orderId)],
);

export const docketLines = pgTable(
  'docket_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    docketId: bigint('docket_id', { mode: 'number' }).notNull(),
    orderLineId: bigint('order_line_id', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    lots: jsonb('lots').$type<{ lotId: number; quantity: number }[]>().notNull().default([]),
    exceptionType: varchar('exception_type', { length: 10 }), // short | damaged | refused
    exceptionQuantity: integer('exception_quantity').notNull().default(0),
    note: text('note'),
  },
  (t) => [index('docket_lines_docket_idx').on(t.docketId)],
);

// ---- Customisation jobs ----

export const customisationJobs = pgTable(
  'customisation_jobs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // JOB-26-00031
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    service: varchar('service', { length: 20 }).notNull(), // embroidery | printing
    status: varchar('status', { length: 20 }).notNull().default('awaiting_artwork'), // awaiting_artwork | proof_sent | approved | scheduled | in_production | quality_check | done | cancelled
    artwork: text('artwork'), // file reference
    placement: varchar('placement', { length: 100 }),
    colours: varchar('colours', { length: 200 }),
    stitchCount: integer('stitch_count'),
    proof: text('proof'), // file reference
    proofToken: varchar('proof_token', { length: 64 }), // hash of the token in the approval link sent by email
    proofDecision: varchar('proof_decision', { length: 10 }), // approved | rejected
    proofDecidedAt: ts('proof_decided_at'),
    proofNote: text('proof_note'),
    machine: varchar('machine', { length: 40 }),
    operatorId: bigint('operator_id', { mode: 'number' }),
    scheduledOn: date('scheduled_on', { mode: 'string' }),
    dueOn: date('due_on', { mode: 'string' }),
    machineMinutes: integer('machine_minutes').notNull().default(0),
    materialsCents: integer('materials_cents').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    doneAt: ts('done_at'),
  },
  (t) => [unique('jobs_number_unique').on(t.organisationId, t.number), index('jobs_order_idx').on(t.orderId), index('jobs_schedule_idx').on(t.scheduledOn)],
);

export type Quote = typeof quotes.$inferSelect;
export type Promotion = typeof promotions.$inferSelect;
export type DeliveryDocket = typeof deliveryDockets.$inferSelect;
export type CustomisationJob = typeof customisationJobs.$inferSelect;
export type Return = typeof returns.$inferSelect;
