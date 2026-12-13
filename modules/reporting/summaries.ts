// Reporting summaries, profit report and exception alerts (spec section 12, phase 2).
//
// sales_daily holds sales by Dili day, location and category. The worker refreshes today and yesterday
// every 15 minutes and rebuilds everything nightly; the profit report reads it, never raw orders. Gross
// profit = net sales − cost of goods (lines with a recorded cost only, plus landed cost adjustments for
// units already sold), with the net sales it can't cover shown beside it (spec section 8).

import { eq, sql } from 'drizzle-orm';
import { rowsOf, type Tx } from '@/lib/db/client';
import { money as fmtMoney } from '@/lib/format';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { addDays } from '@/modules/platform/fx';
import { settings } from '@/modules/platform/schema';

/** Rebuilds the summary rows from `fromDay` on (all days when null), inside the caller's transaction. */
export async function refreshSalesDaily(tx: Tx, organisationId: number, fromDay: string | null) {
  const since = fromDay ? sql`and DATE(o.created_at + interval '9 hours') >= ${fromDay}` : sql``;
  await tx.execute(fromDay ? sql`delete from sales_daily where day >= ${fromDay}` : sql`delete from sales_daily`);
  await tx.execute(sql`
    insert into sales_daily (organisation_id, day, location_id, category_id, orders, units, gross_cents, discount_cents, tax_cents, cost_cents, uncosted_net_cents, refreshed_at)
    select ${organisationId}, DATE(o.created_at + interval '9 hours'), o.location_id, coalesce(p.category_id, 0),
      count(distinct o.id), sum(ol.quantity), sum(ol.unit_price_cents * ol.quantity), sum(ol.discount_cents), sum(ol.tax_cents),
      sum(ol.cost_cents), sum(case when ol.cost_cents > 0 then 0 else ol.unit_price_cents * ol.quantity - ol.discount_cents end), now()
    from orders o join order_lines ol on ol.order_id = o.id
    left join variants v on v.id = ol.variant_id left join products p on p.id = v.product_id
    where o.training = false and o.status <> 'cancelled' ${since}
    group by 2, 3, 4`);
}

export type ProfitRow = { category: string; orders: number; units: number; net: number; cost: number; adjustments: number; profit: number; margin: number | null; uncovered: number };

/** Gross profit and margin by top-level category, from the summaries and the landed cost adjustments. */
export async function profitByCategory(tx: Tx, r: { from: string; to: string; locationId?: number | null }): Promise<ProfitRow[]> {
  const loc = r.locationId ? sql`and s.location_id = ${r.locationId}` : sql``;
  const rows = rowsOf<Record<string, string | number>>(await tx.execute(sql`
    with top as (select c.id, coalesce(t.name_en, c.name_en) as name from categories c left join categories t on t.organisation_id = c.organisation_id and t.path = split_part(c.path, '-', 1) and t.depth = 1),
    sales as (
      select coalesce(top.name, 'No category') as category, sum(s.orders) as orders, sum(s.units) as units, sum(s.gross_cents - s.discount_cents) as net,
        sum(s.cost_cents) as cost, sum(s.uncosted_net_cents) as uncovered
      from sales_daily s left join top on top.id = s.category_id where s.day between ${r.from} and ${r.to} ${loc} group by 1),
    adj as (
      select coalesce(top.name, 'No category') as category, sum(ca.sold_usd_cents) as adjustments
      from cost_adjustments ca join stock_items si on si.id = ca.stock_item_id join variants v on v.id = si.variant_id join products p on p.id = v.product_id left join top on top.id = p.category_id
      where DATE(ca.created_at + interval '9 hours') between ${r.from} and ${r.to} group by 1)
    select k.category, coalesce(orders, 0) as orders, coalesce(units, 0) as units, coalesce(net, 0) as net, coalesce(cost, 0) as cost,
      coalesce(adjustments, 0) as adjustments, coalesce(uncovered, 0) as uncovered
    from (select category from sales union select category from adj) k left join sales on sales.category = k.category left join adj on adj.category = k.category
    order by net desc`)); // join both sides to the union of their categories
  return rows.map((x) => {
    const net = Number(x.net), cost = Number(x.cost), adjustments = Number(x.adjustments), uncovered = Number(x.uncovered);
    const covered = net - uncovered;
    const profit = covered - cost - adjustments;
    return { category: String(x.category), orders: Number(x.orders), units: Number(x.units), net, cost, adjustments, profit, margin: covered > 0 ? profit / covered : null, uncovered };
  });
}

async function text(tx: Tx, key: string, fallback: string) {
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  return r ? String(r.value) : fallback;
}

/**
 * The daily exception digest to the Owner and Manager (spec section 12): discounts above the threshold per
 * staff member, voids, cash discrepancies and after-hours activity. Returns without a receipt join it when
 * returns arrive (M6).
 */
export async function exceptionDigest(tx: Tx, organisationId: number, day: string) {
  const pct = Number(await text(tx, 'exception_discount_percent', '10'));
  const [open, close] = (await text(tx, 'business_hours', '07-20')).split('-').map(Number);
  const discounts = rowsOf<{ name: string; disc: number; gross: number }>(await tx.execute(sql`
    select s.name, sum(ol.discount_cents) as disc, sum(ol.unit_price_cents * ol.quantity) as gross
    from orders o join order_lines ol on ol.order_id = o.id join staff s on s.id = o.staff_id
    where o.training = false and DATE(o.created_at + interval '9 hours') = ${day} and o.status <> 'cancelled'
    group by s.name having sum(ol.discount_cents) * 100 > ${pct}::numeric * sum(ol.unit_price_cents * ol.quantity)`));
  const voids = rowsOf<{ name: string; n: number }>(await tx.execute(sql`
    select s.name, count(*) as n from orders o join staff s on s.id = o.staff_id
    where o.training = false and o.status = 'cancelled' and DATE(o.cancelled_at + interval '9 hours') = ${day} group by s.name`));
  const cash = rowsOf<{ number: string; d: number }>(await tx.execute(sql`
    select number, discrepancy_cents as d from cash_sessions where training = false and discrepancy_cents <> 0 and DATE(closed_at + interval '9 hours') = ${day}`));
  const after = rowsOf<{ n: number }>(await tx.execute(sql`
    select count(*) as n from orders o where o.training = false and DATE(o.created_at + interval '9 hours') = ${day}
      and (extract(hour from o.created_at + interval '9 hours') < ${open} or extract(hour from o.created_at + interval '9 hours') >= ${close})`));
  const money = (c: number) => fmtMoney(Math.abs(c) / 100);
  const items = [
    ...discounts.map((d) => `${d.name} gave ${money(d.disc)} in discounts (${Math.round((d.disc / Math.max(d.gross, 1)) * 100)}% of their sales)`),
    ...voids.map((v) => `${v.name} voided ${v.n} sale${v.n === 1 ? '' : 's'}`),
    ...cash.map((c) => `${c.number} was ${c.d < 0 ? 'short' : 'over'} ${money(c.d)}`),
    ...(Number(after[0]?.n) ? [`${after[0].n} sale${Number(after[0].n) === 1 ? '' : 's'} outside opening hours (${open}:00–${close}:00)`] : []),
  ];
  if (items.length) {
    await notify(tx, organisationId, await staffWithRoles(tx, ['owner', 'manager']), { type: 'exceptions', title: `${items.length} exception${items.length === 1 ? '' : 's'} on ${day}`, body: items.slice(0, 8).join('; '), href: `/staff/reports/day?date=${day}` });
  }
  return items;
}

export const yesterday = (day: string) => addDays(day, -1);
