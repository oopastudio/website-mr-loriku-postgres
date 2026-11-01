import type { Metadata } from 'next';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { normaliseNumber } from '@/lib/numbering';
import { staff } from '@/modules/identity/schema';
import { orders, tills } from '@/modules/sales/schema';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtDate } from '../data';

export const metadata: Metadata = { title: 'Sales' };
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const PAGE = 50;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ q?: string; training?: string; page?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'sale.create') && !can(s.actor, 'report.view')) return <NotAllowed />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  // Cashiers see their own sales (report.view: own shift); others see all
  const own = s.actor.roles.every((r) => r.role === 'cashier');
  const where: SQL[] = [eq(orders.training, sp.training === '1')];
  if (own) where.push(eq(orders.staffId, s.staff.id));
  if (sp.q) {
    const n = normaliseNumber(sp.q);
    where.push(or(sql`regexp_replace(upper(${orders.number}), '[^A-Z0-9]', '', 'g') like ${`%${n}%`}`, ilike(orders.customerPhone, `%${sp.q.replace(/[%_]/g, '')}%`), ilike(orders.customerName, `%${sp.q.replace(/[%_]/g, '')}%`))!);
  }
  const rows = await withOrg((tx) => tx.select({ o: orders, by: staff.name, till: tills.code }).from(orders).leftJoin(staff, eq(staff.id, orders.staffId)).leftJoin(tills, eq(tills.id, orders.tillId))
    .where(and(...where)).orderBy(desc(orders.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  return (
    <>
      <h1>Sales</h1>
      <form className="adm-filters">
        <input className="grow" name="q" placeholder="Sale number (with or without prefix), customer name or phone" defaultValue={sp.q} />
        <select name="training" defaultValue={sp.training ?? ''} aria-label="Kind"><option value="">Real sales</option><option value="1">Training sales</option></select>
        <button className="adm-btn ghost">Search</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>When</th><th>Till</th><th>Staff</th><th>Customer</th><th className="adm-num">Total</th><th>Payment</th><th>Status</th></tr></thead>
          <tbody>
            {list.map(({ o, by, till }) => (
              <tr key={o.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/orders/${o.id}`}>{o.number}</a>{o.flags.length > 0 && <div><span className="adm-pill bad">{o.flags.join(', ').replace(/_/g, ' ')}</span></div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(o.createdAt)}{o.offline && <div className="adm-sub">made offline</div>}</td>
                <td>{till}</td><td>{by}</td><td>{o.customerName ?? o.customerPhone ?? <span className="adm-muted">Walk-in</span>}</td>
                <td className="adm-num">{money(o.totalCents)}</td>
                <td><span className={`adm-pill ${o.paymentStatus === 'paid' ? 'ok' : o.paymentStatus.includes('refund') ? '' : 'warn'}`}>{o.paymentStatus.replace(/_/g, ' ')}</span></td>
                <td>{o.status === 'cancelled' ? <span className="adm-pill bad">voided</span> : o.status}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={8} className="adm-muted">No sales yet. They appear here as tills sync.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/admin/orders', { q: sp.q, training: sp.training, page: p })} />
    </>
  );
}
