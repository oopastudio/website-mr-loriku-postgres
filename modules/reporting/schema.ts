import { bigint, date, timestamp, integer, pgTable, primaryKey } from 'drizzle-orm/pg-core';

// Reporting summaries (spec section 12): sales summarised by day, location and category, refreshed every
// 15 minutes and rebuilt nightly. Profit and summary reports read these rows, not raw orders.

const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const salesDaily = pgTable(
  'sales_daily',
  {
    organisationId: orgId(),
    day: date('day', { mode: 'string' }).notNull(), // Dili day
    locationId: bigint('location_id', { mode: 'number' }).notNull(),
    categoryId: bigint('category_id', { mode: 'number' }).notNull(), // 0 = no category
    orders: integer('orders').notNull(),
    units: integer('units').notNull(),
    grossCents: bigint('gross_cents', { mode: 'number' }).notNull(),
    discountCents: bigint('discount_cents', { mode: 'number' }).notNull(),
    taxCents: bigint('tax_cents', { mode: 'number' }).notNull(),
    costCents: bigint('cost_cents', { mode: 'number' }).notNull(), // lines with a recorded cost only
    uncostedNetCents: bigint('uncosted_net_cents', { mode: 'number' }).notNull(), // net sales with no cost
    refreshedAt: timestamp('refreshed_at', { mode: 'date', precision: 3, withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.day, t.locationId, t.categoryId] })],
);
