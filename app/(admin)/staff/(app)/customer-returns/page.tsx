import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, desc, eq, like as likeOp, or, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { returns } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtDate } from '../data';
import { label, money } from '../quotes/data';
import { REFUND_TO, RETURN_PILL, SOURCES } from './labels';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Customer returns') }; }
const PAGE = 50;
const STATUSES = ['requested', 'open', 'closed', 'declined', 'cancelled'];

export default async function CustomerReturnsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; order?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'return.create') && !can(s.actor, 'order.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.status && STATUSES.includes(sp.status)) where.push(eq(returns.status, sp.status));
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(likeOp(returns.number, like), likeOp(orders.number, like), likeOp(orders.customerName, like), likeOp(orders.customerPhone, like))!);
  }
  const rows = await withOrg((tx) => tx.select({ r: returns, order: orders.number, customer: orders.customerName, phone: orders.customerPhone }).from(returns).innerJoin(orders, eq(orders.id, returns.orderId))
    .where(where.length ? and(...where) : undefined).orderBy(desc(returns.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  return (
    <>
      <h1>{tr('Customer returns')}</h1>
      <p className="adm-muted">{tr('Returns and exchanges from the till, the back office and portal requests. To start one, enter the sale number.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters" action="/staff/customer-returns/new">
        <input className="grow" name="order" placeholder={tr('Sale number to return from, e.g. S-26-00123')} aria-label={tr('Sale number')} />
        <button className="adm-btn ghost">{tr('Start a return')}</button>
      </form>
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Return or sale number, customer name or phone')} defaultValue={sp.q} aria-label={tr('Search')} />
        <select name="status" defaultValue={sp.status ?? ''} aria-label={tr('Status')}>
          <option value="">{tr('Any status')}</option>
          {STATUSES.map((x) => <option key={x} value={x}>{tr.msg(label(x))}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Sale')}</th><th>{tr('Customer')}</th><th>{tr('From')}</th><th>{tr('Refund')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Created')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {list.map(({ r, order, customer, phone }) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/customer-returns/${r.id}`}>{r.number}</a></td>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/orders/${r.orderId}`}>{order}</a></td>
                <td>{customer ?? (phone ? fmtPhone(phone) : null) ?? <span className="adm-muted">{tr('Walk-in')}</span>}</td>
                <td>{SOURCES[r.source] ? tr.msg(SOURCES[r.source]) : r.source}</td>
                <td>{REFUND_TO[r.refundTo] ? tr.msg(REFUND_TO[r.refundTo]) : r.refundTo}</td>
                <td className="adm-num">{money(r.refundCents)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt, tr.lang)}</td>
                <td><span className={`adm-pill ${RETURN_PILL[r.status] ?? ''}`}>{tr.msg(label(r.status))}</span></td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={8}>{sp.q || sp.status ? tr('No returns match.') : tr('No returns yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/staff/customer-returns', { q: sp.q, status: sp.status, page: p })} />
    </>
  );
}
