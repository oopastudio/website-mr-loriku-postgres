import type { Metadata } from 'next';
import { desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { canSeeCost } from '@/modules/purchasing/service';
import { purchaseOrders, suppliers } from '@/modules/purchasing/schema';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../data';
import { canPurchasing, label, money, PO_PILL } from '../data';
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

/** Status pills in sentence case, not the stored key (29 Nov test, round-1 low). */

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Purchase orders') };
}
const STATUSES = ['draft', 'submitted', 'approved', 'rejected', 'ordered', 'partially_received', 'received', 'closed', 'cancelled'];

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const status = STATUSES.includes(sp.status ?? '') ? sp.status! : null;
  const [rows, locations] = await Promise.all([
    withOrg((tx) => {
      const q = tx.select({ p: purchaseOrders, supplier: suppliers.name }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId));
      return (status ? q.where(eq(purchaseOrders.status, status)) : q).orderBy(desc(purchaseOrders.id)).limit(200);
    }, orgId),
    listLocations(orgId),
  ]);
  const loc = new Map(locations.map((l) => [l.id, l.code]));
  const cost = canSeeCost(s.actor, 'purchase_orders');

  return (
    <>
      <div className="adm-between">
        <h1 style={{ margin: 0 }}>{tr('Purchase orders')}</h1>
        {can(s.actor, 'po.draft') && <a className="adm-btn" href="/admin/purchasing/orders/new">{tr('New purchase order')}</a>}
      </div>
      <p className="adm-muted">{tr('Draft, send for approval, mark as sent to the supplier, then receive. The exchange rate is fixed when the order is approved.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <label>{tr('Status')}
          <select name="status" defaultValue={status ?? ''}>
            <option value="">{tr('All')}</option>
            {STATUSES.map((x) => <option key={x} value={x}>{statusLabel(tr, x)}</option>)}
          </select>
        </label>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Supplier')}</th><th>{tr('To')}</th><th>{tr('Expected')}</th>{cost && <th className="adm-num">{tr('Goods')}</th>}{cost && <th className="adm-num">{tr('Est. USD')}</th>}<th>{tr('Created')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ p, supplier }) => (
              <tr key={p.id}>
                <td><a href={`/admin/purchasing/orders/${p.id}`}>{p.number}</a></td>
                <td>{supplier}</td>
                <td className="adm-nowrap">{loc.get(p.destinationId)}</td>
                <td>{fmtDay(p.expectedOn, tr.lang)}</td>
                {cost && <td className="adm-num">{money(p.goodsTotal, p.currency)}</td>}
                {cost && <td className="adm-num">{p.estUsdCents == null ? '—' : money(p.estUsdCents)}</td>}
                <td className="adm-nowrap">{fmtDate(p.createdAt, tr.lang)}</td>
                <td><span className={`adm-pill ${PO_PILL[p.status] ?? ''}`}>{statusLabel(tr, p.status)}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={8}>{status ? tr('No purchase orders {status}.', { status: tr.msg(label(status)) }) : tr('No purchase orders.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
