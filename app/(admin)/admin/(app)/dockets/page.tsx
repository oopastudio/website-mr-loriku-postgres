import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { companies } from '@/modules/customers/schema';
import { deliveryDockets } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { Flash } from '../Flash';
import { canDockets } from '../access';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtDate } from '../data';
import { DOCKET_PILL, DOCKET_STATUS } from './data';

export const metadata: Metadata = { title: 'Delivery dockets' };
const PAGE = 50;

export default async function DocketsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canDockets(s.actor)) return <NotAllowed />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.status && DOCKET_STATUS[sp.status]) where.push(eq(deliveryDockets.status, sp.status));
  if (sp.q) {
    const q = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(ilike(deliveryDockets.number, q), ilike(orders.number, q), ilike(orders.customerName, q), ilike(companies.name, q))!);
  }
  const rows = await withOrg((tx) => tx.select({ d: deliveryDockets, order: orders.number, customer: orders.customerName, phone: orders.customerPhone, company: companies.name }).from(deliveryDockets)
    .innerJoin(orders, eq(orders.id, deliveryDockets.orderId)).leftJoin(companies, eq(companies.id, deliveryDockets.companyId))
    .where(where.length ? and(...where) : undefined).orderBy(desc(deliveryDockets.id)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);

  return (
    <>
      <h1>Delivery dockets</h1>
      <p className="adm-muted">Dockets are drafted from a delivery order, dispatched when they leave, and signed for on the driver’s phone.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder="Docket or order number, customer or company" defaultValue={sp.q} />
        <select name="status" defaultValue={sp.status ?? ''} aria-label="Status"><option value="">Every status</option>{Object.entries(DOCKET_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="adm-btn ghost">Search</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Docket</th><th>Order</th><th>Customer</th><th>Address</th><th className="adm-num">Packages</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {list.map(({ d, order, customer, phone, company }) => (
              <tr key={d.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/dockets/${d.id}`}>{d.number}</a>{d.vehicle && <div className="adm-sub">{d.vehicle}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/orders/${d.orderId}`}>{order}</a>{d.clientPo && <div className="adm-sub">PO {d.clientPo}</div>}</td>
                <td>{company ?? customer ?? fmtPhone(phone)}{company && customer && <div className="adm-sub">{customer}</div>}</td>
                <td style={{ whiteSpace: 'pre-line' }}>{d.deliveryAddress ?? <span className="adm-muted">No address</span>}</td>
                <td className="adm-num">{d.packages}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(d.createdAt)}{d.dispatchedAt && <div className="adm-sub">out {fmtDate(d.dispatchedAt)}</div>}</td>
                <td><span className={`adm-pill ${DOCKET_PILL[d.status] ?? ''}`}>{DOCKET_STATUS[d.status] ?? d.status}</span>{d.receivedByName && <div className="adm-sub">Signed by {d.receivedByName}</div>}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={7} className="adm-muted">{sp.status || sp.q ? 'No dockets match.' : 'No dockets yet. Draft one from a delivery order.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/admin/dockets', { status: sp.status, q: sp.q, page: p })} />
    </>
  );
}
