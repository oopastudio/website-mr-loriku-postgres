import type { Metadata } from 'next';
import { and, desc, eq, gte, ilike as likeOp, lt, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, contactFields } from '@/lib/permissions';
import { normaliseNumber } from '@/lib/numbering';
import { orders, tills } from '@/modules/sales/schema';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtWhen } from '../data';
import { change, periodOf } from '../periods';
import { PeriodStrip } from '../PeriodStrip';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Orders') }; }
const money = (c: number) => `$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAGE = 50;
const CHANNELS: Record<string, string> = { till: 'Till', portal: 'Portal', staff: 'Staff', exchange: 'Exchange' };
const FULFIL: Record<string, string> = { unfulfilled: 'Not sent yet', ready: 'Ready to collect', partially_fulfilled: 'Partly sent', fulfilled: 'Sent' };
const METHOD: Record<string, string> = { delivery: 'Delivery', pickup: 'Pickup', counter: 'In store' };
const FULFIL_PILL: Record<string, string> = { unfulfilled: 'warn', ready: 'lim', partially_fulfilled: 'lim', fulfilled: 'ok' };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ q?: string; training?: string; channel?: string; page?: string; period?: string }> }) {
  const s = await requireStaff();
  const contact = contactFields(s.actor);
  if (!can(s.actor, 'sale.create') && !can(s.actor, 'report.view') && !can(s.actor, 'order.pick_pack_dispatch')) return <NotAllowed />;
  const tr = await staffTr();
  // Same rule as the order page: roles that only pick, pack and deliver don't see money (29 Nov test, H8)
  const seesMoney = ['sale.create', 'order.manage', 'credit.manage', 'invoice.create'].some((p) => can(s.actor, p as Parameters<typeof can>[1]));
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  // Cashiers see their own sales (report.view: own shift); others see all
  const own = s.actor.roles.every((r) => r.role === 'cashier');
  const where: SQL[] = [eq(orders.training, sp.training === '1')];
  if (own) where.push(eq(orders.staffId, s.staff.id));
  if (sp.channel && CHANNELS[sp.channel]) where.push(eq(orders.channel, sp.channel));
  if (sp.q) {
    const n = normaliseNumber(sp.q);
    where.push(or(sql`regexp_replace(upper(${orders.number}), '[^A-Z0-9]', '', 'g') like ${`%${n}%`}`, likeOp(orders.customerPhone, `%${sp.q.replace(/[%_]/g, '')}%`), likeOp(orders.customerName, `%${sp.q.replace(/[%_]/g, '')}%`))!);
  }
  const items = sql<number>`(select coalesce(sum(ol.quantity), 0) from order_lines ol where ol.order_id = ${orders.id})`;
  const rows = await withOrg((tx) => tx.select({ o: orders, till: tills.code, items }).from(orders).leftJoin(tills, eq(tills.id, orders.tillId))
    .where(and(...where)).orderBy(desc(orders.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  // The strip above the list, like Shopify's: today, the last 7 or 30 days, each compared with the period before.
  // Same scope as the list (own sales for cashiers, real or training); the search and channel don't change it.
  const { period, from, to, prevFrom, prevTo } = periodOf(sp.period);
  const totals = async (start: Date, end: Date) => {
    const scope: SQL[] = [eq(orders.training, sp.training === '1'), gte(orders.createdAt, start), lt(orders.createdAt, end)];
    if (own) scope.push(eq(orders.staffId, s.staff.id));
    const [t] = await withOrg((tx) => tx.select({
      orders: sql<number>`count(*)`,
      items: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then ${items} end), 0)`,
      sales: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then ${orders.totalCents} end), 0)`,
      waiting: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' and ${orders.channel} <> 'till' and ${orders.fulfilmentStatus} <> 'fulfilled' then 1 end), 0)`,
    }).from(orders).where(and(...scope)), s.actor.organisationId);
    return { orders: Number(t?.orders ?? 0), items: Number(t?.items ?? 0), sales: Number(t?.sales ?? 0), waiting: Number(t?.waiting ?? 0) };
  };
  const [cur, prev] = await Promise.all([totals(from, to), totals(prevFrom, prevTo)]);
  const strip = [
    { label: tr('Orders'), value: cur.orders.toLocaleString('en-AU'), change: change(cur.orders, prev.orders) },
    { label: tr('Items ordered'), value: cur.items.toLocaleString('en-AU'), change: change(cur.items, prev.items) },
    ...(seesMoney ? [{ label: tr('Sales'), value: money(cur.sales), change: change(cur.sales, prev.sales) }] : []),
    { label: tr('Waiting to send'), value: cur.waiting.toLocaleString('en-AU'), change: null },
  ];
  const keep = { q: sp.q, training: sp.training, channel: sp.channel };
  const cols = seesMoney ? 9 : 7;
  return (
    <>
      <div className="adm-between">
        <h1>{tr('Orders')}</h1>
        {can(s.actor, 'quote.create') && <a className="adm-btn" href="/staff/quotes/new">{tr('Create order')}</a>}
      </div>
      <PeriodStrip tr={tr} period={period} path="/staff/orders" keep={keep} items={strip} />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Sale number (with or without prefix), customer name or phone')} defaultValue={sp.q} />
        <select name="training" defaultValue={sp.training ?? ''} aria-label={tr('Kind')}><option value="">{tr('Real sales')}</option><option value="1">{tr('Training sales')}</option></select>
        <select name="channel" defaultValue={sp.channel ?? ''} aria-label={tr('Channel')}><option value="">{tr('All channels')}</option>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table adm-list">
          <thead><tr><th>{tr('Order')}</th><th>{tr('Date')}</th><th>{tr('Customer')}</th><th>{tr('Channel')}</th>{seesMoney && <><th className="adm-num">{tr('Total')}</th><th>{tr('Payment status')}</th></>}<th>{tr('Fulfilment status')}</th><th className="adm-num">{tr('Items')}</th><th>{tr('Delivery method')}</th></tr></thead>
          <tbody>
            {list.map(({ o, till, items: n }) => {
              const voided = o.status === 'cancelled';
              const atTill = o.channel === 'till';
              return (
                <tr key={o.id} className={voided ? 'adm-voided' : undefined}>
                  <td><a href={`/staff/orders/${o.id}`}>{o.number}</a>{voided && <> <span className="adm-pill bad">{tr('voided')}</span></>}{o.flags.map((f) => <span key={f}> <span className="adm-pill bad">{statusLabel(tr, f)}</span></span>)}</td>
                  <td>{fmtWhen(o.createdAt)}{o.offline && <span className="adm-muted"> · {tr('made offline')}</span>}</td>
                  <td className="adm-clip">{o.customerName ?? (contact.phone ? o.customerPhone : null) ?? <span className="adm-muted">{tr('Walk-in')}</span>}</td>
                  <td title={atTill && till ? till : undefined}>{atTill ? tr('Till') : (CHANNELS[o.channel] ? tr.msg(CHANNELS[o.channel]) : o.channel)}</td>
                  {seesMoney && <>
                    <td className="adm-num">{money(o.totalCents)}</td>
                    <td><span className={`adm-pill dot ${o.paymentStatus === 'paid' ? 'ok' : o.paymentStatus.includes('refund') ? '' : 'warn'}`}>{statusLabel(tr, o.paymentStatus)}</span></td>
                  </>}
                  <td>{atTill ? <span className="adm-pill dot ok">{tr('Fulfilled')}</span>
                    : <><span className={`adm-pill dot ${FULFIL_PILL[o.fulfilmentStatus] ?? ''}`}>{FULFIL[o.fulfilmentStatus] ? tr.msg(FULFIL[o.fulfilmentStatus]) : statusLabel(tr, o.fulfilmentStatus)}</span>{(o.approval === 'staff' || o.approval === 'buyer') && <span className="adm-muted"> · {tr('waiting for approval')}</span>}</>}</td>
                  <td className="adm-num">{tr(Number(n) === 1 ? '{n} item' : '{n} items', { n: Number(n) })}</td>
                  <td>{atTill ? tr('In store') : tr.msg(METHOD[o.fulfilment] ?? 'Pickup')}</td>
                </tr>
              );
            })}
            {!list.length && <EmptyRows cols={cols}>{tr('No sales yet. They appear here as tills sync.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/staff/orders', { q: sp.q, training: sp.training, channel: sp.channel, page: p })} />
    </>
  );
}
