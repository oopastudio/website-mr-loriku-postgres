import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, desc, eq, like as likeOp, or, type SQL } from 'drizzle-orm';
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
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Delivery dockets') }; }
const PAGE = 50;

export default async function DocketsPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canDockets(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.status && DOCKET_STATUS[sp.status]) where.push(eq(deliveryDockets.status, sp.status));
  if (sp.q) {
    const q = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(likeOp(deliveryDockets.number, q), likeOp(orders.number, q), likeOp(orders.customerName, q), likeOp(companies.name, q))!);
  }
  const rows = await withOrg((tx) => tx.select({ d: deliveryDockets, order: orders.number, customer: orders.customerName, phone: orders.customerPhone, company: companies.name }).from(deliveryDockets)
    .innerJoin(orders, eq(orders.id, deliveryDockets.orderId)).leftJoin(companies, eq(companies.id, deliveryDockets.companyId))
    .where(where.length ? and(...where) : undefined).orderBy(desc(deliveryDockets.id)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);

  return (
    <>
      <h1>{tr('Delivery dockets')}</h1>
      <p className="adm-muted">{tr('Dockets are drafted from a delivery order, dispatched when they leave, and signed for on the driver’s phone.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Docket or order number, customer or company')} defaultValue={sp.q} />
        <select name="status" defaultValue={sp.status ?? ''} aria-label={tr('Status')}><option value="">{tr('Every status')}</option>{Object.entries(DOCKET_STATUS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Docket')}</th><th>{tr('Order')}</th><th>{tr('Customer')}</th><th>{tr('Address')}</th><th className="adm-num">{tr('Packages')}</th><th>{tr('Created')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {list.map(({ d, order, customer, phone, company }) => (
              <tr key={d.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/dockets/${d.id}`}>{d.number}</a>{d.vehicle && <div className="adm-sub">{d.vehicle}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/orders/${d.orderId}`}>{order}</a>{d.clientPo && <div className="adm-sub">{tr('PO {po}', { po: d.clientPo })}</div>}</td>
                <td>{company ?? customer ?? fmtPhone(phone)}{company && customer && <div className="adm-sub">{customer}</div>}</td>
                <td style={{ whiteSpace: 'pre-line' }}>{d.deliveryAddress ?? <span className="adm-muted">{tr('No address')}</span>}</td>
                <td className="adm-num">{d.packages}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(d.createdAt, tr.lang)}{d.dispatchedAt && <div className="adm-sub">{tr('out {when}', { when: fmtDate(d.dispatchedAt, tr.lang) })}</div>}</td>
                <td><span className={`adm-pill ${DOCKET_PILL[d.status] ?? ''}`}>{DOCKET_STATUS[d.status] ? tr.msg(DOCKET_STATUS[d.status]) : d.status}</span>{d.receivedByName && <div className="adm-sub">{tr('Signed by {name}', { name: d.receivedByName })}</div>}</td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={7}>{sp.status || sp.q ? tr('No dockets match.') : tr('No dockets yet. Draft one from a delivery order.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/staff/dockets', { status: sp.status, q: sp.q, page: p })} />
    </>
  );
}
