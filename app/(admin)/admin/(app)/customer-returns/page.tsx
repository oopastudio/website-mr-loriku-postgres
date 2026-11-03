import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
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

export const metadata: Metadata = { title: 'Customer returns' };
const PAGE = 50;
const STATUSES = ['requested', 'open', 'closed', 'declined', 'cancelled'];

export default async function CustomerReturnsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; order?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'return.create') && !can(s.actor, 'order.manage')) return <NotAllowed />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.status && STATUSES.includes(sp.status)) where.push(eq(returns.status, sp.status));
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(ilike(returns.number, like), ilike(orders.number, like), ilike(orders.customerName, like), ilike(orders.customerPhone, like))!);
  }
  const rows = await withOrg((tx) => tx.select({ r: returns, order: orders.number, customer: orders.customerName, phone: orders.customerPhone }).from(returns).innerJoin(orders, eq(orders.id, returns.orderId))
    .where(where.length ? and(...where) : undefined).orderBy(desc(returns.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  return (
    <>
      <h1>Customer returns</h1>
      <p className="adm-muted">Returns and exchanges from the till, the back office and portal requests. To start one, enter the sale number.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters" action="/admin/customer-returns/new">
        <input className="grow" name="order" placeholder="Sale number to return from, e.g. S-26-00123" aria-label="Sale number" />
        <button className="adm-btn ghost">Start a return</button>
      </form>
      <form className="adm-filters">
        <input className="grow" name="q" placeholder="Return or sale number, customer name or phone" defaultValue={sp.q} aria-label="Search" />
        <select name="status" defaultValue={sp.status ?? ''} aria-label="Status">
          <option value="">Any status</option>
          {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
        </select>
        <button className="adm-btn ghost">Search</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Sale</th><th>Customer</th><th>From</th><th>Refund</th><th className="adm-num">Amount</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {list.map(({ r, order, customer, phone }) => (
              <tr key={r.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/customer-returns/${r.id}`}>{r.number}</a></td>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/orders/${r.orderId}`}>{order}</a></td>
                <td>{customer ?? (phone ? fmtPhone(phone) : null) ?? <span className="adm-muted">Walk-in</span>}</td>
                <td>{SOURCES[r.source] ?? r.source}</td>
                <td>{REFUND_TO[r.refundTo] ?? r.refundTo}</td>
                <td className="adm-num">{money(r.refundCents)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.createdAt)}</td>
                <td><span className={`adm-pill ${RETURN_PILL[r.status] ?? ''}`}>{label(r.status)}</span></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={8} className="adm-muted">{sp.q || sp.status ? 'No returns match.' : 'No returns yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/admin/customer-returns', { q: sp.q, status: sp.status, page: p })} />
    </>
  );
}
