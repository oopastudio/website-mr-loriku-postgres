import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { wmsLinkOverview } from '@/modules/wms/sync';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { EmptyRows } from '../../EmptyRows';
import { wmsOrdersOverview } from '@/modules/wms/orders';
import { resendOrderAction, resyncSkuAction } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Warehouse (WMS)') };
}

const PILL: Record<string, string> = { linked: 'ok', pending: 'warn', error: 'bad' };
const ORDER_PILL: Record<string, string> = { sent: 'ok', shipped: 'ok', pending: 'warn', error: 'bad' };
const when = (d: string | Date | null) => (d ? new Date(d).toLocaleString('en-AU', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '');

// Which items are stocked at the Branditall warehouse and whether each is linked to its SKU in the WMS (phase 1)
export default async function WmsLinksPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const sp = await searchParams;
  const tr = await staffTr();
  const { supplier, rows, configured } = await wmsLinkOverview(s.actor);
  const notLinked = rows.filter((r) => r.status !== 'linked').length;
  const orders = await wmsOrdersOverview(s.actor);

  return (
    <>
      <header className="adm-set-head">
        <h1>{tr('Warehouse (WMS)')}</h1>
        <p>{tr('Items stocked at the Branditall warehouse and their SKU in the warehouse system. An item is stocked there when it is linked to the warehouse supplier; its variant SKU becomes the warehouse code.')}</p>
      </header>
      <Flash ok={sp.ok} error={sp.error} />
      {!configured && <p className="adm-muted">{tr('The warehouse isn’t set up on this server (WMS_API_URL and WMS_API_KEY), so nothing is sent yet.')}</p>}

      <div className="adm-set-stack">
        <div className="adm-between">
          <h2 style={{ margin: 0 }}>{tr('Linked items')}</h2>
          <div className="adm-row">
            {supplier && <a className="adm-btn ghost" href={`/staff/purchasing/suppliers/${supplier.id}`}>{tr('Add items ({code})', { code: supplier.code })}</a>}
            {notLinked > 0 && (
              <form action={resyncSkuAction}><input type="hidden" name="stockItemId" value="all" /><button className="adm-btn">{tr('Sync all not linked ({n})', { n: notLinked })}</button></form>
            )}
          </div>
        </div>
        {!supplier && <p className="adm-muted">{tr('There is no warehouse supplier yet. Run the seed (npm run db:seed) to add SUP-WMS.')}</p>}
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th>{tr('SKU')}</th><th>{tr('Category')}</th><th>{tr('Status')}</th><th>{tr('Last synced')}</th><th>{tr('Problem')}</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.stock_item_id}>
                  <td>{r.product}{r.variant && r.variant !== 'Default Title' && <div className="adm-sub">{r.variant}</div>}</td>
                  <td>{r.wms_sku_code || r.sku}</td>
                  <td>{r.category_path ?? ''}</td>
                  <td><span className={`adm-pill ${PILL[r.status ?? ''] ?? ''}`}>{r.status ? tr.msg(r.status) : tr('not synced')}</span></td>
                  <td>{when(r.last_synced_at)}</td>
                  <td className="adm-sub">{r.last_error ?? ''}</td>
                  <td>
                    <form action={resyncSkuAction}><input type="hidden" name="stockItemId" value={r.stock_item_id} /><button className="adm-btn ghost small">{tr('Sync again')}</button></form>
                  </td>
                </tr>
              ))}
              {!rows.length && <EmptyRows cols={7}>{tr('No items are stocked at the warehouse yet.')}</EmptyRows>}
            </tbody>
          </table>
        </div>
        <p className="adm-muted">{tr('Warehouse categories are set under Purchasing and stock. Find variants with an empty or shared SKU with npm run wms:sku-report.')}</p>

        <h2 style={{ margin: 0 }}>{tr('Orders to the warehouse')}</h2>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('PO')}</th><th>{tr('Status')}</th><th>{tr('Warehouse order')}</th><th>{tr('AWB')}</th><th>{tr('Cost')}</th><th>{tr('Problem')}</th><th /></tr></thead>
            <tbody>
              {orders.orders.map((o) => (
                <tr key={o.po_id}>
                  <td><a href={`/staff/purchasing/orders/${o.po_id}`}>{o.number}</a><div className="adm-sub">{tr.msg(o.po_status)}</div></td>
                  <td><span className={`adm-pill ${ORDER_PILL[o.status] ?? ''}`}>{tr.msg(o.status)}</span></td>
                  <td>{o.wms_order_number ?? ''}</td>
                  <td>{o.awb_number ?? ''}</td>
                  <td>{o.total_cost_cents != null ? `$${(o.total_cost_cents / 100).toFixed(2)}` : ''}</td>
                  <td className="adm-sub">{o.last_error ?? o.note ?? ''}</td>
                  <td>
                    {o.status === 'error' && (
                      <form action={resendOrderAction}><input type="hidden" name="poId" value={o.po_id} /><button className="adm-btn ghost small">{tr('Send again')}</button></form>
                    )}
                  </td>
                </tr>
              ))}
              {!orders.orders.length && <EmptyRows cols={7}>{tr('No orders to the warehouse yet.')}</EmptyRows>}
            </tbody>
          </table>
        </div>

        {orders.inbox.length > 0 && (
          <>
            <h2 style={{ margin: 0 }}>{tr('Warehouse messages that failed')}</h2>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Received')}</th><th>{tr('Event')}</th><th>{tr('Problem')}</th></tr></thead>
                <tbody>
                  {orders.inbox.map((m) => (
                    <tr key={m.id}><td>{when(m.received_at)}</td><td>{m.type}<div className="adm-sub">{m.event_id}</div></td><td className="adm-sub">{m.error ?? ''}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </>
  );
}
