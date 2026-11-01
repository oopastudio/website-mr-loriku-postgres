// Advanced dashboard (spec section 8, phase 4): the period against the one before it, sales by week,
// channels, best sellers, slow movers, and sell-through and days of cover by category. Sales figures use
// Shopify's definitions (net = gross − discounts; profit counts only lines with a recorded cost) and read the
// sales_daily summaries where they can; order counts, channels and products need the order lines.

import { sql } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';

export type Range = { from: string; to: string; locationId?: number | null };
const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) => (await tx.execute(q)) as unknown as T[];
const loc = (r: Range, col: string) => (r.locationId ? sql`and ${sql.raw(col)} = ${r.locationId}` : sql``);
const orderDay = sql`(o.created_at at time zone 'Asia/Dili')::date`;
const liveOrders = (r: Range) => sql`o.training = false and o.status <> 'cancelled' and ${orderDay} between ${r.from}::date and ${r.to}::date ${loc(r, 'o.location_id')}`;

export type Totals = { net: number; cost: number; uncovered: number; profit: number; margin: number | null; orders: number; units: number; aov: number };

export async function totals(tx: Tx, r: Range): Promise<Totals> {
  const [s] = await rows<{ net: number; cost: number; uncovered: number; units: number }>(tx, sql`
    select coalesce(sum(gross_cents - discount_cents), 0)::bigint as net, coalesce(sum(cost_cents), 0)::bigint as cost,
      coalesce(sum(uncosted_net_cents), 0)::bigint as uncovered, coalesce(sum(units), 0)::int as units
    from sales_daily where day between ${r.from}::date and ${r.to}::date ${loc(r, 'location_id')}`);
  const [o] = await rows<{ n: number }>(tx, sql`select count(*)::int as n from orders o where ${liveOrders(r)}`);
  const net = Number(s.net), cost = Number(s.cost), uncovered = Number(s.uncovered);
  const profit = net - uncovered - cost; // profit on the costed lines only
  return { net, cost, uncovered, profit, margin: net - uncovered > 0 ? profit / (net - uncovered) : null, orders: o.n, units: s.units, aov: o.n ? Math.round(net / o.n) : 0 };
}

/** Net sales per week (Monday start), or per day for a range of five weeks or less. Empty buckets included. */
export async function salesSeries(tx: Tx, r: Range) {
  const days = (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1;
  const unit = days <= 35 ? 'day' : 'week';
  const step = unit === 'day' ? sql`interval '1 day'` : sql`interval '7 days'`;
  const bucket = unit === 'day' ? sql`day` : sql`date_trunc('week', day)::date`;
  const start = unit === 'day' ? sql`${r.from}::date` : sql`date_trunc('week', ${r.from}::date)::date`;
  const list = await rows<{ bucket: string; net: number }>(tx, sql`
    with b as (select generate_series(${start}, ${r.to}::date, ${step})::date as bucket),
    s as (select ${bucket} as bucket, sum(gross_cents - discount_cents)::bigint as net from sales_daily where day between ${r.from}::date and ${r.to}::date ${loc(r, 'location_id')} group by 1)
    select b.bucket::text, coalesce(s.net, 0)::bigint as net from b left join s on s.bucket = b.bucket order by 1`);
  return { unit, points: list.map((p) => ({ bucket: p.bucket, net: Number(p.net) })) };
}

export async function byChannel(tx: Tx, r: Range) {
  return (await rows<{ channel: string; orders: number; net: number }>(tx, sql`
    select o.channel, count(distinct o.id)::int as orders, coalesce(sum(ol.unit_price_cents::bigint * ol.quantity - ol.discount_cents), 0)::bigint as net
    from orders o join order_lines ol on ol.order_id = o.id where ${liveOrders(r)} group by 1 order by 3 desc`)).map((x) => ({ ...x, net: Number(x.net) }));
}

/** Best sellers by net sales, with units, margin on costed lines, and units on hand now. */
export async function topProducts(tx: Tx, r: Range, limit = 10) {
  return (await rows<{ product_id: number; title: string; units: number; net: number; cost: number; costed: number; on_hand: number }>(tx, sql`
    with sold as (
      select v.product_id, sum(ol.quantity - ol.returned)::int as units, sum(ol.unit_price_cents::bigint * ol.quantity - ol.discount_cents)::bigint as net,
        sum(ol.cost_cents)::bigint as cost, sum(case when ol.cost_cents > 0 then ol.unit_price_cents::bigint * ol.quantity - ol.discount_cents else 0 end)::bigint as costed
      from orders o join order_lines ol on ol.order_id = o.id join variants v on v.id = ol.variant_id where ${liveOrders(r)} group by 1
    )
    select s.product_id, p.title, s.units, s.net, s.cost, s.costed,
      (select coalesce(sum(sl.available + sl.committed + sl.on_hold), 0)::int from stock_levels sl join stock_items si on si.id = sl.stock_item_id join variants v2 on v2.id = si.variant_id
        where v2.product_id = s.product_id ${loc(r, 'sl.location_id')}) as on_hand
    from sold s join products p on p.id = s.product_id order by s.net desc limit ${limit}`)).map((x) => ({
    ...x, net: Number(x.net), margin: Number(x.costed) > 0 ? (Number(x.costed) - Number(x.cost)) / Number(x.costed) : null,
  }));
}

/** Items in stock that haven't sold for `days` days, most money tied up first. */
export async function slowMovers(tx: Tx, r: Range & { days: number }, limit = 12) {
  return (await rows<{ title: string; variant: string; sku: string | null; on_hand: number; value: number; last_sold: string | null }>(tx, sql`
    with stock as (
      select si.id, si.variant_id, sum(sl.available + sl.committed + sl.on_hold)::int as on_hand, si.avg_cost_cents
      from stock_levels sl join stock_items si on si.id = sl.stock_item_id where si.tracked ${loc(r, 'sl.location_id')} group by si.id
      having sum(sl.available + sl.committed + sl.on_hold) > 0
    ),
    last as (
      select ol.stock_item_id, max(${orderDay}) as day from order_lines ol join orders o on o.id = ol.order_id
      where o.training = false and o.status <> 'cancelled' ${loc(r, 'o.location_id')} group by 1
    )
    select p.title, v.title as variant, v.sku, st.on_hand, (st.on_hand * st.avg_cost_cents)::bigint as value, last.day::text as last_sold
    from stock st join variants v on v.id = st.variant_id join products p on p.id = v.product_id left join last on last.stock_item_id = st.id
    where last.day is null or last.day < ${r.to}::date - ${r.days}::int
    order by value desc, st.on_hand desc limit ${limit}`)).map((x) => ({ ...x, value: Number(x.value) }));
}

/** Per top-level category: units sold in the range, on hand now, sell-through and days of cover. */
export async function categoryCover(tx: Tx, r: Range) {
  const days = (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1;
  const list = await rows<{ category: string; sold: number; on_hand: number; value: number }>(tx, sql`
    with top as (select c.id, coalesce(t.name_en, c.name_en) as name from categories c left join categories t on t.path = split_part(c.path, '-', 1) and t.depth = 1),
    sold as (
      select coalesce(top.name, 'No category') as category, sum(ol.quantity - ol.returned)::int as units
      from orders o join order_lines ol on ol.order_id = o.id join variants v on v.id = ol.variant_id join products p on p.id = v.product_id left join top on top.id = p.category_id
      where ${liveOrders(r)} and ol.service is null group by 1
    ),
    stock as (
      select coalesce(top.name, 'No category') as category, sum(sl.available + sl.committed + sl.on_hold)::int as units, sum((sl.available + sl.committed + sl.on_hold) * si.avg_cost_cents)::bigint as value
      from stock_levels sl join stock_items si on si.id = sl.stock_item_id join variants v on v.id = si.variant_id join products p on p.id = v.product_id left join top on top.id = p.category_id
      where si.tracked ${loc(r, 'sl.location_id')} group by 1
    )
    select coalesce(s.category, st.category) as category, coalesce(s.units, 0) as sold, coalesce(st.units, 0) as on_hand, coalesce(st.value, 0)::bigint as value
    from sold s full join stock st on st.category = s.category order by 2 desc, 4 desc`);
  return list.map((x) => {
    const perDay = x.sold / days;
    return { ...x, value: Number(x.value), sellThrough: x.sold + x.on_hand > 0 ? x.sold / (x.sold + x.on_hand) : null, cover: perDay > 0 ? Math.round(Math.max(0, x.on_hand) / perDay) : null };
  });
}

/** Change from the previous figure, as a fraction; null when there's nothing to compare with. */
export const change = (now: number, before: number) => (before ? (now - before) / Math.abs(before) : null);
