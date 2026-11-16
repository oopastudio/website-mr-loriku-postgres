import { sql } from 'drizzle-orm';
import { bigint, boolean, date, datetime, index, int, mysqlTable, primaryKey, text, unique, varchar } from 'drizzle-orm/mysql-core';

// Inventory (spec sections 2 and 3, brief A4.1): stock items, stock levels per location, lots with expiry,
// the append-only ledger, and stock counts. Sellable data (variant) is kept apart from counted data.
//
// The database itself guarantees the ledger rule (migration 0005): ledger rows compute their own
// qty_after, can't be changed or deleted, and a stock level or lot level that doesn't equal the ledger's
// running balance is rejected when the transaction commits.

const ts = (name: string) => datetime(name, { mode: 'date', fsp: 3 });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const STATES = ['available', 'committed', 'damaged', 'on_hold', 'incoming'] as const;
export type StockState = (typeof STATES)[number];

/** One per variant. Cost lives here, never on the variant. */
export const stockItems = mysqlTable(
  'stock_items',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    variantId: bigint('variant_id', { mode: 'number' }).notNull(),
    tracked: boolean('tracked').notNull().default(true), // false for services
    avgCostCents: int('avg_cost_cents').notNull().default(0),
    lastCostCents: int('last_cost_cents').notNull().default(0),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('stock_items_variant_unique').on(t.variantId)],
);

/** Per item and location. on_hand = available + committed + damaged + on_hold (incoming sits outside). */
export const stockLevels = mysqlTable(
  'stock_levels',
  {
    organisationId: orgId(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    available: int('available').notNull().default(0),
    committed: int('committed').notNull().default(0),
    damaged: int('damaged').notNull().default(0),
    onHold: int('on_hold').notNull().default(0),
    incoming: int('incoming').notNull().default(0),
    active: boolean('active').notNull().default(true),
    version: int('version').notNull().default(0), // compare-and-swap (spec section 3, rule 1)
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.stockItemId, t.locationId] }), index('stock_levels_location_idx').on(t.locationId)],
);

/** Every product is tracked by lot (spec section 12). For clothing the lot is the supplier batch or receipt. */
export const lots = mysqlTable(
  'lots',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    code: varchar('code', { length: 40 }).notNull(), // L-{YYMMDD}-{nn}, or the supplier's batch
    supplierLot: varchar('supplier_lot', { length: 80 }),
    expiresOn: date('expires_on', { mode: 'string' }),
    certificateUrl: varchar('certificate_url', { length: 1000 }),
    note: text('note'),
    createdBy: bigint('created_by', { mode: 'number' }),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [unique('lots_item_code_unique').on(t.stockItemId, t.code), index('lots_expiry_idx').on(t.expiresOn)],
);

/** Stock per lot and location, for the on-hand states. Sums to the stock level. */
export const lotLevels = mysqlTable(
  'lot_levels',
  {
    organisationId: orgId(),
    lotId: bigint('lot_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    available: int('available').notNull().default(0),
    committed: int('committed').notNull().default(0),
    damaged: int('damaged').notNull().default(0),
    onHold: int('on_hold').notNull().default(0),
    updatedAt: ts('updated_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [primaryKey({ columns: [t.lotId, t.locationId] }), index('lot_levels_item_idx').on(t.stockItemId, t.locationId)],
);

/** Append-only. qty_after is set by the database (running balance per item, location and state). */
export const ledgerEntries = mysqlTable(
  'ledger_entries',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    groupId: varchar('group_id', { length: 36 }).notNull(), // one business event = one group
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    lotId: bigint('lot_id', { mode: 'number' }),
    state: varchar('state', { length: 12 }).notNull(),
    delta: int('delta').notNull(),
    qtyAfter: int('qty_after').notNull().default(0),
    lotQtyAfter: int('lot_qty_after'),
    reason: varchar('reason', { length: 30 }).notNull(), // section 3 table, snake_case
    refType: varchar('ref_type', { length: 30 }),
    refId: varchar('ref_id', { length: 40 }),
    note: text('note'),
    staffId: bigint('staff_id', { mode: 'number' }),
    deviceId: bigint('device_id', { mode: 'number' }),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index('ledger_balance_idx').on(t.stockItemId, t.locationId, t.state, t.id),
    index('ledger_lot_idx').on(t.lotId, t.locationId, t.state, t.id),
    index('ledger_group_idx').on(t.groupId),
    index('ledger_created_idx').on(t.createdAt),
  ],
);

/** A stock count is a session: counts are entered, submitted, then a manager approves (section 3, rule 4). */
export const stockCounts = mysqlTable(
  'stock_counts',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    number: varchar('number', { length: 20 }).notNull(), // CNT-YY-nnnn
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    status: varchar('status', { length: 12 }).notNull().default('open'), // open | submitted | approved | rejected
    note: text('note'),
    createdBy: bigint('created_by', { mode: 'number' }).notNull(),
    createdAt: ts('created_at').notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    submittedBy: bigint('submitted_by', { mode: 'number' }),
    submittedAt: ts('submitted_at'),
    decidedBy: bigint('decided_by', { mode: 'number' }),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    ledgerGroupId: varchar('ledger_group_id', { length: 36 }),
  },
  (t) => [unique('stock_counts_org_number_unique').on(t.organisationId, t.number)],
);

export const stockCountLines = mysqlTable(
  'stock_count_lines',
  {
    id: bigint('id', { mode: 'number' }).autoincrement().primaryKey(),
    organisationId: orgId(),
    countId: bigint('count_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    lotId: bigint('lot_id', { mode: 'number' }).notNull(),
    counted: int('counted').notNull(),
    expected: int('expected'), // lot's available when submitted
  },
  (t) => [unique('stock_count_lines_unique').on(t.countId, t.lotId)],
);

export type StockItem = typeof stockItems.$inferSelect;
export type StockLevel = typeof stockLevels.$inferSelect;
export type Lot = typeof lots.$inferSelect;
