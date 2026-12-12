import { bigint, bigserial, index, jsonb, pgTable, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

// Branditall warehouse (WMS-Integrated) link, phase 1: which of our stock items exist as a SKU in the WMS.
// An item is "stocked at the warehouse" when it has a supplier_items row for the WMS supplier (SUP-WMS);
// linking it there queues wms.sku.sync, which creates the SKU in the WMS and lists it on channel ML-TOKO with
// externalSku = the stock item id, so the warehouse's shipments point straight at our rows.

const ts = (name: string) => timestamp(name, { mode: 'date', precision: 3, withTimezone: true });

export const WMS_LINK_STATUSES = ['pending', 'linked', 'error'] as const;
export type WmsLinkStatus = (typeof WMS_LINK_STATUSES)[number];

export const wmsSkuLinks = pgTable(
  'wms_sku_links',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    stockItemId: bigint('stock_item_id', { mode: 'number' }).notNull(),
    wmsSkuCode: varchar('wms_sku_code', { length: 64 }).notNull(), // the variant's SKU, as sent to the WMS
    status: varchar('status', { length: 10 }).notNull().default('pending'), // pending | linked | error
    lastSyncedAt: ts('last_synced_at'),
    lastError: text('last_error'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [unique('wms_sku_links_stock_item_unique').on(t.stockItemId), index('wms_sku_links_status_idx').on(t.status)],
);

export type WmsSkuLink = typeof wmsSkuLinks.$inferSelect;

// ---- Phase 2: replenishment orders and the warehouse's webhooks ----

/**
 * pending: queued to send · sent: the WMS has it (order number known) · error: the WMS refused it (last_error) ·
 * shipped: replenishment.shipped arrived (costs on the PO lines) · cancelled: cancelled in the WMS and here.
 * short_closed is recorded in note only: the order still ships what was found.
 */
export const WMS_ORDER_STATUSES = ['pending', 'sent', 'error', 'shipped', 'cancelled'] as const;
export type WmsOrderStatus = (typeof WMS_ORDER_STATUSES)[number];

/** One per purchase order to the warehouse supplier: the replenishment order in the WMS (externalOrderId = PO number). */
export const wmsOrders = pgTable(
  'wms_orders',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    poId: bigint('po_id', { mode: 'number' }).notNull(),
    externalOrderId: varchar('external_order_id', { length: 80 }).notNull(), // our PO number
    wmsOrderId: varchar('wms_order_id', { length: 64 }),
    wmsOrderNumber: varchar('wms_order_number', { length: 40 }),
    status: varchar('status', { length: 12 }).notNull().default('pending'),
    wmsStatus: varchar('wms_status', { length: 30 }), // the WMS's own status, as last seen
    awbNumber: varchar('awb_number', { length: 80 }),
    courier: varchar('courier', { length: 40 }),
    shipmentNumber: varchar('shipment_number', { length: 40 }),
    shippedAt: ts('shipped_at'),
    totalCostCents: bigint('total_cost_cents', { mode: 'number' }), // replenishment.shipped total, the WMS journal's amount
    note: text('note'),
    lastError: text('last_error'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [unique('wms_orders_po_unique').on(t.poId), index('wms_orders_external_idx').on(t.externalOrderId), index('wms_orders_number_idx').on(t.wmsOrderNumber)],
);

/** Every webhook the WMS sent, stored as it came before it is processed (through the outbox). The event id is unique. */
export const wmsInbox = pgTable(
  'wms_inbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: bigint('organisation_id', { mode: 'number' }).notNull(),
    eventId: varchar('event_id', { length: 100 }).notNull(), // X-WMS-Event-Id
    type: varchar('type', { length: 60 }).notNull(),
    payload: jsonb('payload').notNull(),
    status: varchar('status', { length: 12 }).notNull().default('received'), // received | processed | ignored | error
    error: text('error'),
    receivedAt: ts('received_at').notNull().defaultNow(),
    processedAt: ts('processed_at'),
  },
  (t) => [unique('wms_inbox_event_unique').on(t.eventId), index('wms_inbox_status_idx').on(t.status)],
);

export type WmsOrder = typeof wmsOrders.$inferSelect;
