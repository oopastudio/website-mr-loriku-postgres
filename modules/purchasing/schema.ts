import { uniqueIndex, bigint, bigserial, boolean, date, timestamp, index, integer, jsonb, numeric, pgTable, primaryKey, text, unique, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Purchasing, transfers and costing (spec section 7, section 12 phase 2): suppliers, multi-currency
// purchase orders, receiving on transfers, landed costs, supplier bills and payments, returns to supplier
// and replenishment rules.
//
// Money in a supplier's currency is stored in that currency's minor units next to its ISO code; every
// USD figure is in US cents. Rates are "1 unit of the currency = rate USD".

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();
const rate = (name: string) => numeric(name, { precision: 18, scale: 8 });

export const suppliers = pgTable(
  'suppliers',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 20 }).notNull(), // SUP-AU-004
    name: varchar('name', { length: 200 }).notNull(),
    country: varchar('country', { length: 2 }).notNull(), // ISO 3166 alpha-2
    phone: varchar('phone', { length: 40 }),
    email: varchar('email', { length: 200 }),
    defaultCurrency: varchar('default_currency', { length: 3 }).notNull().default('USD'),
    termsDays: integer('terms_days').notNull().default(30),
    leadTimeDays: integer('lead_time_days').notNull().default(14),
    note: text('note'),
    active: boolean('active').notNull().default(true),
    // external: an ordinary supplier. wms: the Branditall warehouse (SUP-WMS), the same company: no bills,
    // payments, credit notes or returns to supplier; its orders become replenishment orders in the WMS
    kind: varchar('kind', { length: 10 }).notNull().default('external'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('suppliers_org_code_unique').on(t.organisationId, t.code)],
);

export const SUPPLIER_KINDS = ['external', 'wms'] as const;

/** What a supplier sells us: their SKU, case pack, minimum order and lead time per variant (spec section 7). */
export const supplierItems = pgTable(
  'supplier_items',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    supplierId: bigint('supplier_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    supplierSku: varchar('supplier_sku', { length: 80 }),
    casePack: integer('case_pack').notNull().default(1),
    minOrder: integer('min_order').notNull().default(1),
    leadTimeDays: integer('lead_time_days'),
    lastCost: integer('last_cost'), // in the supplier's currency
    currency: varchar('currency', { length: 3 }),
    preferred: boolean('preferred').notNull().default(false),
  },
  (t) => [unique('supplier_items_unique').on(t.supplierId, t.stockItemId), index('supplier_items_item_idx').on(t.stockItemId)],
);

export const PO_STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'ordered', 'partially_received', 'received', 'closed', 'cancelled'] as const;

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // PO-26-0137
    supplierId: bigint('supplier_id', { mode: 'number' }).notNull(),
    destinationId: bigint('destination_id', { mode: 'number' }).notNull(), // location
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    currency: varchar('currency', { length: 3 }).notNull(),
    rateToUsd: rate('rate_to_usd'), // copied from the rate table when approved, so the USD estimate is fixed
    rateDate: date('rate_date', { mode: 'string' }),
    termsDays: integer('terms_days').notNull(),
    reference: varchar('reference', { length: 100 }), // supplier's quote or order reference
    expectedOn: date('expected_on', { mode: 'string' }),
    note: text('note'),
    goodsTotal: bigint('goods_total', { mode: 'number' }).notNull().default(0), // in PO currency
    estUsdCents: bigint('est_usd_cents', { mode: 'number' }), // goods + extras at the approval rate
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    submittedAt: ts('submitted_at'),
    decidedBy: bigint('decided_by', { mode: 'number' }),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    orderedAt: ts('ordered_at'),
    closedAt: ts('closed_at'),
  },
  (t) => [unique('purchase_orders_org_number_unique').on(t.organisationId, t.number), index('purchase_orders_status_idx').on(t.status), index('purchase_orders_supplier_idx').on(t.supplierId)],
);

export const poLines = pgTable(
  'po_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    poId: bigint('po_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    unitCost: integer('unit_cost').notNull(), // PO currency, minor units
    accepted: integer('accepted').notNull().default(0),
    rejected: integer('rejected').notNull().default(0),
    cancelled: integer('cancelled').notNull().default(0),
    // Orders to the Branditall warehouse: what replenishment.shipped said left the warehouse, at the WMS's cost
    wmsShippedQty: integer('wms_shipped_qty'),
    wmsUnitCost: numeric('wms_unit_cost', { precision: 14, scale: 4 }), // USD, 4 places as the WMS sends it
    wmsCostCents: integer('wms_cost_cents'), // the line's cost (qty × unit, rounded once by the WMS)
  },
  (t) => [index('po_lines_po_idx').on(t.poId)],
);

/**
 * Freight, duty and fees, each in its own currency. Added before receipt they go into the landed cost;
 * added after receipt (within 60 days) they are a landed cost adjustment (spec section 12).
 */
export const poExtraCosts = pgTable(
  'po_extra_costs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    poId: bigint('po_id', { mode: 'number' }).notNull(),
    type: varchar('type', { length: 12 }).notNull(), // freight | duty | fee
    description: varchar('description', { length: 200 }),
    amount: integer('amount').notNull(), // in its own currency
    currency: varchar('currency', { length: 3 }).notNull(),
    rateToUsd: rate('rate_to_usd'), // set when it is costed
    usdCents: integer('usd_cents'),
    adjustment: boolean('adjustment').notNull().default(false), // added after goods were received
    addedBy: bigint('added_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('po_extra_costs_po_idx').on(t.poId)],
);

export const TRANSFER_STATUSES = ['draft', 'ready', 'in_transit', 'partially_received', 'received', 'cancelled'] as const;

/** Blank origin = a receipt against a purchase order; both set = a move between locations (section 7). */
export const transfers = pgTable(
  'transfers',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // TR-26-0045
    originId: bigint('origin_id', { mode: 'number' }),
    destinationId: bigint('destination_id', { mode: 'number' }),
    poId: bigint('po_id', { mode: 'number' }),
    status: varchar('status', { length: 20 }).notNull().default('draft'),
    note: text('note'),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    shippedAt: ts('shipped_at'),
    receivedAt: ts('received_at'),
  },
  (t) => [unique('transfers_org_number_unique').on(t.organisationId, t.number), index('transfers_po_idx').on(t.poId), index('transfers_status_idx').on(t.status)],
);

export const transferLines = pgTable(
  'transfer_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    transferId: bigint('transfer_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    lotId: bigint('lot_id', { mode: 'number' }), // origin lot for moves; null on a PO receipt until received
    poLineId: bigint('po_line_id', { mode: 'number' }),
    quantity: integer('quantity').notNull(),
    accepted: integer('accepted').notNull().default(0),
    rejected: integer('rejected').notNull().default(0),
    cancelled: integer('cancelled').notNull().default(0),
  },
  (t) => [index('transfer_lines_transfer_idx').on(t.transferId)],
);

/** One receiving event: what was accepted or rejected, at which rate and landed cost. Feeds costing and the three-way match. */
export const receipts = pgTable(
  'receipts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    transferId: bigint('transfer_id', { mode: 'number' }).notNull(),
    poId: bigint('po_id', { mode: 'number' }),
    receivedOn: date('received_on', { mode: 'string' }).notNull(),
    rateToUsd: rate('rate_to_usd'), // PO currency to USD on the receipt date
    receivedBy: bigint('received_by', { mode: 'number' }).notNull(),
    ledgerGroupId: varchar('ledger_group_id', { length: 40 }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('receipts_po_idx').on(t.poId)],
);

export const receiptLines = pgTable(
  'receipt_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    receiptId: bigint('receipt_id', { mode: 'number' }).notNull(),
    transferLineId: bigint('transfer_line_id', { mode: 'number' }).notNull(),
    poLineId: bigint('po_line_id', { mode: 'number' }),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    lotId: bigint('lot_id', { mode: 'number' }),
    accepted: integer('accepted').notNull().default(0),
    rejected: integer('rejected').notNull().default(0),
    cancelled: integer('cancelled').notNull().default(0),
    rejectReason: varchar('reject_reason', { length: 20 }), // damaged | wrong_item | short_shipped
    overReceived: integer('over_received').notNull().default(0),
    landedUnitUsdCents: integer('landed_unit_usd_cents'), // goods + extras per unit, at the receipt rate
    avgBefore: integer('avg_before'),
    avgAfter: integer('avg_after'),
    // Orders to the Branditall warehouse: the share of the line's WMS cost this receipt takes out of in transit
    // (1310): accepted units to inventory, rejected or lost units to transit loss. Null for other suppliers.
    wmsValueCents: integer('wms_value_cents'),
    wmsLossCents: integer('wms_loss_cents'),
  },
  (t) => [index('receipt_lines_receipt_idx').on(t.receiptId), index('receipt_lines_po_line_idx').on(t.poLineId)],
);

/** A landed cost adjustment's share for units already sold: cost of goods, dated when posted (section 12). */
export const costAdjustments = pgTable(
  'cost_adjustments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    extraCostId: bigint('extra_cost_id', { mode: 'number' }).notNull(),
    poId: bigint('po_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    inStockUsdCents: integer('in_stock_usd_cents').notNull(), // went into average cost
    soldUsdCents: integer('sold_usd_cents').notNull(), // posted to cost of goods
    avgBefore: integer('avg_before').notNull(),
    avgAfter: integer('avg_after').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('cost_adjustments_created_idx').on(t.createdAt)],
);

/** A supplier bill (or a supplier credit note, kind = credit), in the supplier's currency. */
export const supplierBills = pgTable(
  'supplier_bills',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // BILL-26-00012
    kind: varchar('kind', { length: 8 }).notNull().default('bill'), // bill | credit
    supplierId: bigint('supplier_id', { mode: 'number' }).notNull(),
    poId: bigint('po_id', { mode: 'number' }),
    rtsId: bigint('rts_id', { mode: 'number' }),
    supplierRef: varchar('supplier_ref', { length: 100 }).notNull(), // their invoice or credit note number
    billDate: date('bill_date', { mode: 'string' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    total: bigint('total', { mode: 'number' }).notNull(), // goods + extras billed, supplier currency
    paid: bigint('paid', { mode: 'number' }).notNull().default(0), // paid or credited against it
    costedUsdCents: bigint('costed_usd_cents', { mode: 'number' }).notNull(), // at the rate stock was costed
    costRate: rate('cost_rate').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | part_paid | paid | void
    match: varchar('match', { length: 12 }).notNull().default('matched'), // matched | variance | accepted
    variances: jsonb('variances').notNull().default([]),
    varianceAcceptedBy: bigint('variance_accepted_by', { mode: 'number' }),
    varianceNote: text('variance_note'),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('supplier_bills_org_number_unique').on(t.organisationId, t.number), uniqueIndex('supplier_bills_ref_unique').on(t.organisationId, t.supplierId, t.kind, sql`lower(${t.supplierRef})`) /* INV-001 and inv-001 are the same bill */, index('supplier_bills_status_idx').on(t.status, t.dueDate)],
);

export const supplierBillLines = pgTable(
  'supplier_bill_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    billId: bigint('bill_id', { mode: 'number' }).notNull(),
    poLineId: bigint('po_line_id', { mode: 'number' }),
    stockItemId: bigint('stock_item_id', { mode: 'number' }),
    description: varchar('description', { length: 200 }),
    quantity: integer('quantity').notNull(),
    unitCost: integer('unit_cost').notNull(), // supplier currency
  },
  (t) => [index('supplier_bill_lines_bill_idx').on(t.billId)],
);

/** Money paid to a supplier: the amount in their currency and the USD that actually left the bank. */
export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // PAY-26-00007
    supplierId: bigint('supplier_id', { mode: 'number' }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    usdCents: bigint('usd_cents', { mode: 'number' }).notNull(),
    method: varchar('method', { length: 20 }).notNull().default('bank_transfer'),
    reference: varchar('reference', { length: 100 }),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('supplier_payments_org_number_unique').on(t.organisationId, t.number)],
);

/** How a payment or a credit note settles bills. The exchange gain or loss is worked out per allocation. */
export const supplierAllocations = pgTable(
  'supplier_allocations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    billId: bigint('bill_id', { mode: 'number' }).notNull(),
    paymentId: bigint('payment_id', { mode: 'number' }),
    creditId: bigint('credit_id', { mode: 'number' }), // a supplier_bills row of kind credit
    amount: bigint('amount', { mode: 'number' }).notNull(), // supplier currency
    usdCents: bigint('usd_cents', { mode: 'number' }).notNull(), // USD paid for this share
    costedUsdCents: bigint('costed_usd_cents', { mode: 'number' }).notNull(), // its share of the costed amount
    fxGainCents: bigint('fx_gain_cents', { mode: 'number' }).notNull(), // costed − paid; negative is a loss
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('supplier_allocations_bill_idx').on(t.billId)],
);

/** Returns to supplier (spec section 12): stock goes on hold, then out; the credit note is recorded against bills. */
export const returnsToSupplier = pgTable(
  'returns_to_supplier',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // RTS-26-0003
    supplierId: bigint('supplier_id', { mode: 'number' }).notNull(),
    poId: bigint('po_id', { mode: 'number' }),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('draft'), // draft | on_hold | sent | credited | cancelled
    reason: varchar('reason', { length: 20 }).notNull(), // faulty | wrong_item | warranty | recall
    note: text('note'),
    creditBillId: bigint('credit_bill_id', { mode: 'number' }),
    replacementPoId: bigint('replacement_po_id', { mode: 'number' }),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
  },
  (t) => [unique('returns_to_supplier_org_number_unique').on(t.organisationId, t.number)],
);

export const rtsLines = pgTable(
  'rts_lines',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    rtsId: bigint('rts_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    lotId: bigint('lot_id', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    unitCostUsdCents: integer('unit_cost_usd_cents'), // average cost when sent
  },
  (t) => [index('rts_lines_rts_idx').on(t.rtsId)],
);

/** Minimum and maximum per item per location: drive location-first replenishment (spec section 12). */
export const stockRules = pgTable(
  'stock_rules',
  {
    organisationId: orgId(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    minQty: integer('min_qty').notNull(),
    maxQty: integer('max_qty').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.stockItemId, t.locationId] })],
);

/**
 * Phase 4 reorder suggestions: a minimum and maximum worked out from how fast the item sells at the
 * location, the supplier's lead time and the safety days in Settings. Accepting one writes the stock rule.
 * A dismissed suggestion stays dismissed until the numbers it suggests change.
 */
export const reorderSuggestions = pgTable(
  'reorder_suggestions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    unitsSold: integer('units_sold').notNull(), // in the look-back window
    days: integer('days').notNull(), // look-back window
    perDay: numeric('per_day', { precision: 12, scale: 4 }).notNull(),
    leadTimeDays: integer('lead_time_days').notNull(),
    currentMin: integer('current_min'),
    currentMax: integer('current_max'),
    suggestedMin: integer('suggested_min').notNull(),
    suggestedMax: integer('suggested_max').notNull(),
    available: integer('available').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | accepted | dismissed
    decidedBy: bigint('decided_by', { mode: 'number' }),
    decidedAt: ts('decided_at'),
    calculatedAt: ts('calculated_at').notNull().defaultNow(),
  },
  (t) => [unique('reorder_suggestions_item_location_unique').on(t.stockItemId, t.locationId), index('reorder_suggestions_status_idx').on(t.status)],
);

export type Supplier = typeof suppliers.$inferSelect;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type PoLine = typeof poLines.$inferSelect;
export type Transfer = typeof transfers.$inferSelect;
export type SupplierBill = typeof supplierBills.$inferSelect;
