// Reports, phase 1 (spec section 8): daily sales summary, payments by tender, gross profit, sales by
// product, stock on hand and value at average cost, and the end-of-day summary. Definitions follow
// Shopify's so figures stay comparable:
//   gross sales = price × quantity, before tax and discounts
//   net sales   = gross − discounts (− returns, from M6)
//   total sales = net + tax
//   gross profit = net sales − cost of goods, counting only lines with a recorded cost (the rest is shown as "uncovered")
// Training sales and voided sales are left out. Dates are Dili days.

import { and, eq, sql, type SQL } from 'drizzle-orm';
import { affectedRows, rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { enqueue } from '@/lib/outbox';
import { money as fmtMoney } from '@/lib/format';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { approvalRequests } from '@/modules/approvals/schema';
import { alertUnmatched } from '@/modules/finance/service';
import { runCreditHold } from '@/modules/customers/service';
import { salesDaily } from './schema';
import { exceptionDigest, refreshSalesDaily, yesterday } from './summaries';
import { dailyRuns } from '@/modules/finance/schema';
import { lots, stockLevels } from '@/modules/inventory/schema';
import { settings } from '@/modules/platform/schema';
import { cashSessions, orders } from '@/modules/sales/schema';

export type Range = { from: string; to: string; locationId?: number | null; staffId?: number | null; shiftId?: number | null };

const DAY = sql`DATE(o.created_at + interval '9 hours')`;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function orderFilter(r: Range): SQL {
  if (!isDay(r.from) || !isDay(r.to)) throw new Error('Dates must be YYYY-MM-DD');
  const parts = [sql`o.training = false`, sql`o.status <> 'cancelled'`, sql`${DAY} between ${r.from} and ${r.to}`];
  if (r.locationId) parts.push(sql`o.location_id = ${r.locationId}`);
  if (r.staffId) parts.push(sql`o.staff_id = ${r.staffId}`);
  if (r.shiftId != null) parts.push(sql`o.cash_session_id = ${r.shiftId}`);
  return sql.join(parts, sql` and `);
}

/** A Cashier's "own shift": the cash session of their latest till sale (0 when they have none). */
export async function ownShift(tx: Tx, staffId: number) {
  const [r] = rowsOf<{ id: number }>(await tx.execute(sql`select cash_session_id as id from orders where staff_id = ${staffId} and training = false and cash_session_id is not null order by created_at desc limit 1`));
  return r ? Number(r.id) : 0;
}

export type SalesRow = { day: string; orders: number; gross: number; discounts: number; net: number; tax: number; total: number; cost: number; profit: number; uncovered: number };

/** Daily sales summary with gross profit, one row per day. */
export async function salesByDay(tx: Tx, r: Range): Promise<SalesRow[]> {
  const rows = rowsOf<SalesRow>(await tx.execute(sql`
    with l as (
      select ${DAY} as day, o.id as order_id, ol.unit_price_cents * ol.quantity as gross, ol.discount_cents as disc, ol.tax_cents as tax, ol.cost_cents as cost
      from orders o join order_lines ol on ol.order_id = o.id where ${orderFilter(r)}
    )
    select day, count(distinct order_id) as orders, sum(gross) as gross, sum(disc) as discounts, sum(gross - disc) as net, sum(tax) as tax,
           sum(gross - disc + tax) as total, sum(cost) as cost, sum(case when cost > 0 then gross - disc - cost else 0 end) as profit,
           sum(case when cost > 0 then 0 else gross - disc end) as uncovered
    from l group by day order by day`));
  return rows.map((x) => ({ ...x, orders: Number(x.orders) }));
}

/** Payments by tender in the range (refunds are negative), by the day the money moved. */
export async function paymentsByTender(tx: Tx, r: Range & { sessionId?: number | null }) {
  if (!isDay(r.from) || !isDay(r.to)) throw new Error('Dates must be YYYY-MM-DD');
  return rowsOf<{ method: string; status: string; count: number; amount: number }>(await tx.execute(sql`
    select p.method, p.status, count(*) as count, sum(p.amount_cents) as amount
    from payments p join orders o on o.id = p.order_id
    where o.training = false and DATE(p.created_at + interval '9 hours') between ${r.from} and ${r.to}
      ${r.locationId ? sql`and o.location_id = ${r.locationId}` : sql``} ${r.sessionId ? sql`and p.cash_session_id = ${r.sessionId}` : sql``}
    group by p.method, p.status, p.amount_cents > 0 order by p.method`)); // refunds and cancelled transfers in separate rows (QA loop 2026-12-03, L1 F-9)
}

export async function salesByProduct(tx: Tx, r: Range, limit = 200) {
  return rowsOf<{ sku: string; title: string; qty: number; net: number; cost: number }>(await tx.execute(sql`
    select coalesce(ol.sku, '') as sku, ol.title, sum(ol.quantity) as qty, sum(ol.unit_price_cents * ol.quantity - ol.discount_cents) as net,
           sum(ol.cost_cents) as cost
    from orders o join order_lines ol on ol.order_id = o.id where ${orderFilter(r)}
    group by ol.sku, ol.title order by net desc limit ${limit}`));
}

/** Stock on hand and value at average cost, rolled up by top-level category (spec section 2, rule 3). */
export async function stockValue(tx: Tx, locationId?: number | null) {
  return rowsOf<{ category: string; path: string; units: number; value: string; uncosted: number }>(await tx.execute(sql`
    select coalesce(top.name_en, 'Needs a category') as category, coalesce(top.path, '') as path,
           sum(sl.available + sl.committed + sl.damaged + sl.on_hold) as units,
           sum((sl.available + sl.committed + sl.damaged + sl.on_hold) * si.avg_cost_cents) as value,
           sum(case when si.avg_cost_cents = 0 and (sl.available + sl.committed + sl.damaged + sl.on_hold) <> 0 then 1 else 0 end) as uncosted
    from stock_levels sl join stock_items si on si.id = sl.stock_item_id join variants v on v.id = si.variant_id join products p on p.id = v.product_id
    left join categories c on c.id = p.category_id left join categories top on top.organisation_id = c.organisation_id and top.path = split_part(c.path, '-', 1) and top.depth = 1
    where ${locationId ? sql`sl.location_id = ${locationId}` : sql`true`}
    group by top.name_en, top.path order by top.path is null, top.path`));
}

/** Units on hand straight from the ledger, for checking that reports match it. */
export async function ledgerUnits(tx: Tx, locationId?: number | null): Promise<number> {
  const [r] = rowsOf<{ n: number }>(await tx.execute(sql`
    select coalesce(sum(delta), 0) as n from ledger_entries where state in ('available', 'committed', 'damaged', 'on_hold')
      ${locationId ? sql`and location_id = ${locationId}` : sql``}`));
  return Number(r.n);
}

// ---- End-of-day summary ----

export async function daySummary(tx: Tx, day: string, locationId?: number | null) {
  const r = { from: day, to: day, locationId };
  const [sales] = await salesByDay(tx, r);
  const tenders = await paymentsByTender(tx, r);
  const sessions = await tx.select().from(cashSessions).where(and(eq(cashSessions.training, false), sql`DATE(${cashSessions.openedAt} + interval '9 hours') = ${day}`, locationId ? eq(cashSessions.locationId, locationId) : undefined));
  const voids = (await tx.select({ n: sql<number>`count(*)`, amount: sql<number>`coalesce(sum(${orders.totalCents}), 0)` }).from(orders)
    .where(and(eq(orders.status, 'cancelled'), eq(orders.training, false), sql`DATE(${orders.cancelledAt} + interval '9 hours') = ${day}`)))[0];
  const approvals = await tx.select({ type: approvalRequests.type, status: approvalRequests.status, n: sql<number>`count(*)` }).from(approvalRequests)
    .where(sql`DATE(${approvalRequests.createdAt} + interval '9 hours') = ${day}`).groupBy(approvalRequests.type, approvalRequests.status);
  const negative = (await tx.select({ n: sql<number>`count(*)` }).from(stockLevels).where(and(sql`${stockLevels.available} < 0`, locationId ? eq(stockLevels.locationId, locationId) : undefined)))[0].n;
  const expiring = (await tx.select({ n: sql<number>`count(distinct ${lots.id})` }).from(lots)
    .where(sql`${lots.expiresOn} between ${day}::date and ${day}::date + 30 and exists (select 1 from lot_levels ll where ll.lot_id = ${lots.id} and ll.available + ll.on_hold > 0)`))[0].n;
  return {
    day,
    sales: sales ?? { day, orders: 0, gross: 0, discounts: 0, net: 0, tax: 0, total: 0, cost: 0, profit: 0, uncovered: 0 },
    tenders,
    sessions: sessions.map((s) => ({ id: s.id, number: s.number, status: s.status, discrepancy: s.discrepancyCents })),
    cashDiscrepancy: sessions.reduce((n, s) => n + (s.discrepancyCents ?? 0), 0),
    voids,
    approvals,
    negativeStock: negative,
    expiringIn30Days: expiring,
  };
}

const dili = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
};

/** Claims today's run of a job; false if it already ran. */
async function claim(tx: Tx, organisationId: number, job: string, day: string) {
  return affectedRows(await tx.insert(dailyRuns).values({ organisationId, job, day }).onConflictDoNothing()) > 0;
}

/**
 * Worker job, every few minutes. Once a day after closing time (Settings, default 21:00 Dili) the Owner gets
 * the end-of-day summary; once a day the alerts go out (lots expiring in 90 and 30 days, transfers unmatched,
 * credit holds, yesterday's exceptions) and the reporting summaries are rebuilt; they refresh every 15 minutes.
 */
export async function runDailyJobs(organisationId: number, now = new Date()) {
  return withOrg(async (tx) => {
    const { day, hour } = dili(now);
    const [setting] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'end_of_day_hour'));
    const closingHour = Number(setting?.value ?? 21);
    const done: string[] = [];
    if (hour >= closingHour && (await claim(tx, organisationId, 'end_of_day', day))) {
      const s = await daySummary(tx, day);
      const owners = await staffWithRoles(tx, ['owner']);
      const money = (c: number) => fmtMoney(c / 100);
      await notify(tx, organisationId, owners, {
        type: 'end_of_day', title: `End of day ${day}: ${money(s.sales.total)} from ${s.sales.orders} sales`,
        body: `Cash ${s.cashDiscrepancy === 0 ? 'balanced' : `${s.cashDiscrepancy < 0 ? 'short' : 'over'} ${money(Math.abs(s.cashDiscrepancy))}`} · ${s.voids.n} voids · ${s.negativeStock} items below zero`,
        href: `/staff/reports/day?date=${day}`,
      });
      await enqueue(tx, organisationId, 'email.send', { to: 'owner', template: 'end_of_day', summary: s });
      done.push('end_of_day');
    }
    if (await claim(tx, organisationId, 'alerts', day)) {
      // Lots expiring in exactly 90 or 30 days, still in stock (spec section 12)
      const expiring = rowsOf<{ code: string; expires: string; days: number; title: string }>(await tx.execute(sql`
        select l.code, l.expires_on as expires, (l.expires_on - ${day}::date) as days, p.title
        from lots l join stock_items si on si.id = l.stock_item_id join variants v on v.id = si.variant_id join products p on p.id = v.product_id
        where (l.expires_on - ${day}::date) in (90, 30) and exists (select 1 from lot_levels ll where ll.lot_id = l.id and ll.available + ll.on_hold > 0)`));
      if (expiring.length) {
        await notify(tx, organisationId, await staffWithRoles(tx, ['logistics', 'manager']), {
          type: 'lot.expiring', title: `${expiring.length} lot${expiring.length === 1 ? '' : 's'} expiring in 30 or 90 days`, body: expiring.slice(0, 5).map((e) => `${e.title} (${e.code}, ${e.expires})`).join('; '), href: '/staff/reports/stock',
        });
      }
      await alertUnmatched(tx, organisationId);
      await runCreditHold(tx, organisationId, day);
      await exceptionDigest(tx, organisationId, yesterday(day));
      done.push('alerts');
    }
    // Yesterday's journal to the accounting system, when a connector is set to send automatically
    if (await claim(tx, organisationId, 'accounting_sync', day)) {
      const { autoSync } = await import('@/modules/finance/connectors');
      await autoSync(tx, organisationId);
      done.push('accounting_sync');
    }
    // Reorder suggestions from the latest sales, once a day
    if (await claim(tx, organisationId, 'reorder', day)) {
      const { refreshSuggestions } = await import('@/modules/purchasing/reorder');
      await refreshSuggestions(tx, organisationId, now);
      done.push('reorder');
    }
    // Orders to the Branditall warehouse against the WMS, and in transit per PO: a report (worker, wms.reconcile)
    if (process.env.WMS_API_URL && process.env.WMS_API_KEY && (await claim(tx, organisationId, 'wms_reconcile', day))) {
      await enqueue(tx, organisationId, 'wms.reconcile', { day });
      done.push('wms_reconcile');
    }
    // Reporting summaries: rebuilt in full once a night, today and yesterday refreshed every 15 minutes
    if (await claim(tx, organisationId, 'summaries_rebuild', day)) {
      await refreshSalesDaily(tx, organisationId, null);
      done.push('summaries_rebuild');
    } else {
      const [last] = await tx.select({ at: sql<Date>`max(refreshed_at)` }).from(salesDaily);
      if (!last?.at || Date.now() - new Date(last.at).getTime() > 15 * 60_000) {
        await refreshSalesDaily(tx, organisationId, yesterday(day));
        done.push('summaries');
      }
    }
    return done;
  }, organisationId);
}
