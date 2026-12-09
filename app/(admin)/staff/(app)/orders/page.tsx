import type { Metadata } from 'next';
import { and, desc, eq, like as likeOp, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, contactFields } from '@/lib/permissions';
import { normaliseNumber } from '@/lib/numbering';
import { staff } from '@/modules/identity/schema';
import { orders, tills } from '@/modules/sales/schema';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtDate } from '../data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Orders') }; }
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const PAGE = 50;
const CHANNELS: Record<string, string> = { till: 'Till', portal: 'Portal', staff: 'Staff', exchange: 'Exchange' };
const FULFIL: Record<string, string> = { unfulfilled: 'Not sent yet', ready: 'Ready to collect', partially_fulfilled: 'Partly sent', fulfilled: 'Sent' };
const FULFIL_PILL: Record<string, string> = { unfulfilled: 'warn', ready: 'lim', partially_fulfilled: 'lim', fulfilled: 'ok' };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ q?: string; training?: string; channel?: string; page?: string }> }) {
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
    where.push(or(sql`regexp_replace(upper(${orders.number}), '[^A-Z0-9]', '') like ${`%${n}%`}`, likeOp(orders.customerPhone, `%${sp.q.replace(/[%_]/g, '')}%`), likeOp(orders.customerName, `%${sp.q.replace(/[%_]/g, '')}%`))!);
  }
  const rows = await withOrg((tx) => tx.select({ o: orders, by: staff.name, till: tills.code }).from(orders).leftJoin(staff, eq(staff.id, orders.staffId)).leftJoin(tills, eq(tills.id, orders.tillId))
    .where(and(...where)).orderBy(desc(orders.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  return (
    <>
      <h1>{tr('Orders')}</h1>
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Sale number (with or without prefix), customer name or phone')} defaultValue={sp.q} />
        <select name="training" defaultValue={sp.training ?? ''} aria-label={tr('Kind')}><option value="">{tr('Real sales')}</option><option value="1">{tr('Training sales')}</option></select>
        <select name="channel" defaultValue={sp.channel ?? ''} aria-label={tr('Channel')}><option value="">{tr('All channels')}</option>{Object.entries(CHANNELS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('When')}</th><th>{tr('Till or channel')}</th><th>{tr('Customer')}</th>{seesMoney && <><th className="adm-num">{tr('Total')}</th><th>{tr('Payment')}</th></>}<th>{tr('Fulfilment')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {list.map(({ o, by, till }) => (
              <tr key={o.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/orders/${o.id}`}>{o.number}</a>{o.flags.length > 0 && <div className="adm-flags">{o.flags.map((f) => <span key={f} className="adm-pill bad">{statusLabel(tr, f)}</span>)}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.createdAt, tr.lang)}{o.offline && <div className="adm-sub">{tr('made offline')}</div>}</td>
                <td>{o.channel === 'till' ? till : (CHANNELS[o.channel] ? tr.msg(CHANNELS[o.channel]) : o.channel)}{by && <div className="adm-sub">{by}</div>}</td><td>{o.customerName ?? (contact.phone ? o.customerPhone : null) ?? <span className="adm-muted">{tr('Walk-in')}</span>}</td>
                {seesMoney && <>
                  <td className="adm-num">{money(o.totalCents)}</td>
                  <td><span className={`adm-pill ${o.paymentStatus === 'paid' ? 'ok' : o.paymentStatus.includes('refund') ? '' : 'warn'}`}>{statusLabel(tr, o.paymentStatus)}</span></td>
                </>}
                <td>{o.channel === 'till' ? <span className="adm-muted">{tr('At the till')}</span> : <><span className={`adm-pill ${FULFIL_PILL[o.fulfilmentStatus] ?? ''}`}>{FULFIL[o.fulfilmentStatus] ? tr.msg(FULFIL[o.fulfilmentStatus]) : statusLabel(tr, o.fulfilmentStatus)}</span><div className="adm-sub">{o.fulfilment === 'delivery' ? tr('Delivery') : tr('Pickup')}{o.approval === 'staff' || o.approval === 'buyer' ? ` · ${tr('waiting for approval')}` : ''}</div></>}</td>
                <td>{o.status === 'cancelled' ? <span className="adm-pill bad">{tr('voided')}</span> : tr.msg(o.status)}</td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={seesMoney ? 8 : 6}>{tr('No sales yet. They appear here as tills sync.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/staff/orders', { q: sp.q, training: sp.training, channel: sp.channel, page: p })} />
    </>
  );
}
