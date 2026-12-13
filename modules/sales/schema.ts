import { bigint, bigserial, boolean, timestamp, index, integer, jsonb, pgTable, text, unique, varchar } from 'drizzle-orm/pg-core';

// Sales and POS (spec section 6): tills, cash sessions and movements, orders, lines and payments.
// Money is integer US cents (brief A4.6). Till sales are created offline-first: the till sends each
// operation with its own id (client_id), so a replay after reconnecting never double-posts.

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

/** A till (cash register) at a location, run on a registered device. Code: {location}-T{n}, shown as T{n}. */
export const tills = pgTable(
  'tills',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    deviceId: bigint('device_id', { mode: 'number' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    allowOversell: boolean('allow_oversell').notNull().default(false),
    lastSaleSeq: integer('last_sale_seq').notNull().default(0), // highest synced sale number, so a reinstalled till carries on
    lastSyncAt: ts('last_sync_at'),
    active: boolean('active').notNull().default(true),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('tills_org_code_unique').on(t.organisationId, t.code), unique('tills_device_unique').on(t.deviceId)],
);

export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    clientId: varchar('client_id', { length: 36 }).notNull(),
    number: varchar('number', { length: 30 }).notNull(), // CS-T1-261026-1
    tillId: bigint('till_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('open'), // open | closed
    training: boolean('training').notNull().default(false),
    openedBy: bigint('opened_by', { mode: 'number' }).notNull(),
    openedAt: ts('opened_at').notNull(),
    openingFloatCents: integer('opening_float_cents').notNull(),
    closedBy: bigint('closed_by', { mode: 'number' }),
    closedAt: ts('closed_at'),
    countedCents: integer('counted_cents'),
    expectedCents: integer('expected_cents'),
    discrepancyCents: integer('discrepancy_cents'),
    note: text('note'),
  },
  (t) => [unique('cash_sessions_client_unique').on(t.organisationId, t.clientId), unique('cash_sessions_number_unique').on(t.organisationId, t.number), index('cash_sessions_till_idx').on(t.tillId, t.status)],
);

/** Cash in and out of the drawer (sales and refunds are payments, not movements). Each needs a note. */
export const cashMovements = pgTable(
  'cash_movements',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    clientId: varchar('client_id', { length: 36 }).notNull(),
    cashSessionId: bigint('cash_session_id', { mode: 'number' }).notNull(),
    kind: varchar('kind', { length: 10 }).notNull(), // in | out
    amountCents: integer('amount_cents').notNull(), // positive
    note: text('note').notNull(),
    staffId: bigint('staff_id', { mode: 'number' }).notNull(),
    approvalId: bigint('approval_id', { mode: 'number' }),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [unique('cash_movements_client_unique').on(t.organisationId, t.clientId), index('cash_movements_session_idx').on(t.cashSessionId)],
);

export const orders = pgTable(
  'orders',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    clientId: varchar('client_id', { length: 36 }).notNull(),
    number: varchar('number', { length: 30 }).notNull(), // S-T1-26-000451 (till) | ORD-26-00218
    channel: varchar('channel', { length: 12 }).notNull(), // till | portal | staff | exchange
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    tillId: bigint('till_id', { mode: 'number' }),
    cashSessionId: bigint('cash_session_id', { mode: 'number' }),
    staffId: bigint('staff_id', { mode: 'number' }), // who took it; null for a portal order
    customerName: varchar('customer_name', { length: 200 }),
    customerPhone: varchar('customer_phone', { length: 30 }),
    customerEmail: varchar('customer_email', { length: 200 }),
    accountId: bigint('account_id', { mode: 'number' }), // customer account (portal)
    companyId: bigint('company_id', { mode: 'number' }), // business, reseller or school
    addressId: bigint('address_id', { mode: 'number' }), // company branch or delivery address
    clientPo: varchar('client_po', { length: 60 }),
    quoteId: bigint('quote_id', { mode: 'number' }),
    tenderId: bigint('tender_id', { mode: 'number' }),
    approval: varchar('approval', { length: 16 }).notNull().default('none'), // none | buyer | staff | rejected: who must approve before stock is committed
    paymentMethod: varchar('payment_method', { length: 20 }), // portal: bank_transfer | pay_at_pickup | wallet | terms
    fulfilment: varchar('fulfilment', { length: 10 }).notNull().default('pickup'), // pickup | delivery | counter
    pickupSlotId: bigint('pickup_slot_id', { mode: 'number' }),
    pickupCode: varchar('pickup_code', { length: 16 }), // the QR on the ready notice
    deliveryZoneId: bigint('delivery_zone_id', { mode: 'number' }),
    deliveryAddress: text('delivery_address'),
    deliveryFeeCents: integer('delivery_fee_cents').notNull().default(0),
    depositDueCents: integer('deposit_due_cents').notNull().default(0),
    depositRuleId: bigint('deposit_rule_id', { mode: 'number' }),
    promotionCodes: jsonb('promotion_codes').$type<string[]>().notNull().default([]),
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | completed | cancelled
    paymentStatus: varchar('payment_status', { length: 20 }).notNull().default('unpaid'), // unpaid | partially_paid | paid | partially_refunded | refunded
    fulfilmentStatus: varchar('fulfilment_status', { length: 20 }).notNull().default('unfulfilled'),
    subtotalCents: integer('subtotal_cents').notNull(),
    discountCents: integer('discount_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull(),
    paidCents: integer('paid_cents').notNull().default(0),
    currency: varchar('currency', { length: 3 }).notNull().default('USD'),
    training: boolean('training').notNull().default(false),
    offline: boolean('offline').notNull().default(false),
    flags: jsonb('flags').$type<string[]>().notNull().default([]), // e.g. oversold, stock_conflict
    note: text('note'),
    createdAt: ts('created_at').notNull(), // when the sale happened (on the till)
    syncedAt: ts('synced_at').notNull().defaultNow(),
    completedAt: ts('completed_at'),
    cancelledAt: ts('cancelled_at'),
  },
  (t) => [unique('orders_client_unique').on(t.organisationId, t.clientId), unique('orders_number_unique').on(t.organisationId, t.number), index('orders_created_idx').on(t.createdAt), index('orders_session_idx').on(t.cashSessionId),
    index('orders_company_idx').on(t.companyId)], // pre-production test 13 Dec 2026, finding 27
);

export const orderLines = pgTable(
  'order_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    variantId: bigint('variant_id', { mode: 'number' }),
    stockItemId: bigint('stock_item_id', { mode: 'number' }),
    title: varchar('title', { length: 500 }).notNull(),
    sku: varchar('sku', { length: 255 }),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    listPriceCents: integer('list_price_cents'), // price before an override
    discountCents: integer('discount_cents').notNull().default(0),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull(),
    costCents: integer('cost_cents').notNull().default(0), // average cost at sale, so profit never changes later
    custom: boolean('custom').notNull().default(false),
    lots: jsonb('lots').$type<{ lotId: number; quantity: number }[]>(), // which lots the stock came from
    attributedStaffId: bigint('attributed_staff_id', { mode: 'number' }),
    // M6: order lines that wait, are customised, or are services
    committed: integer('committed').notNull().default(0), // units set aside for this line
    fulfilled: integer('fulfilled').notNull().default(0), // units handed over or delivered
    backordered: integer('backordered').notNull().default(0), // units waiting for stock
    special: boolean('special').notNull().default(false), // special order: a purchase order line is raised for it
    poLineId: bigint('po_line_id', { mode: 'number' }),
    names: jsonb('names').$type<string[]>(), // per-unit personalisation (one entry per unit)
    service: varchar('service', { length: 20 }), // embroidery | printing (a service line)
    jobId: bigint('job_id', { mode: 'number' }),
    returned: integer('returned').notNull().default(0),
  },
  (t) => [index('order_lines_order_idx').on(t.orderId), index('order_lines_variant_idx').on(t.variantId)],
);

export const payments = pgTable(
  'payments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    orderId: bigint('order_id', { mode: 'number' }).notNull(),
    method: varchar('method', { length: 20 }).notNull(), // cash | bank_transfer | wallet | store_credit (+ named custom tenders)
    kind: varchar('kind', { length: 10 }).notNull().default('payment'), // payment | deposit | refund
    tender: varchar('tender', { length: 60 }), // name of a custom tender, e.g. a mobile wallet
    amountCents: integer('amount_cents').notNull(), // negative for a refund
    tenderedCents: integer('tendered_cents'), // cash handed over (change = tendered − amount)
    reference: varchar('reference', { length: 120 }),
    status: varchar('status', { length: 12 }).notNull().default('captured'), // captured | awaiting | refunded
    cashSessionId: bigint('cash_session_id', { mode: 'number' }),
    staffId: bigint('staff_id', { mode: 'number' }), // null for a portal payment matched from the bank
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('payments_order_idx').on(t.orderId), index('payments_session_idx').on(t.cashSessionId)],
);

// A photo of the customer's bank slip or wallet screen, taken at the till as proof of a transfer (Han, 9 Dec 2026).
// Kept apart from payments so lists of payments stay light; one JPEG data URL, shrunk on the device.
export const paymentPhotos = pgTable(
  'payment_photos',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    paymentId: bigint('payment_id', { mode: 'number' }).notNull(),
    photo: text('photo').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('payment_photos_payment_idx').on(t.paymentId)],
);

export type Till = typeof tills.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type CashSession = typeof cashSessions.$inferSelect;
