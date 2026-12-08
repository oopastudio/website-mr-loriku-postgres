import type { Metadata } from 'next';
import { canTenders } from '../access';
import { asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { purchaseOrders, suppliers } from '@/modules/purchasing/schema';
import { SHIPMENT_LABELS, SHIPMENT_STATUSES, type ShipmentStatus } from '@/modules/tenders/service';
import { shipments, tenders } from '@/modules/tenders/schema';
import { createShipmentAction } from './actions';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { fmtDate } from '../data';
import { fmtDay, METHOD, SHIP_PILL } from './data';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Shipments') };
}
const LINE_ROWS = 6; // matches the action
const DONE = ['received', 'delivered_to_client'];

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ status?: string; tender?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'shipment.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const filter = sp.status ?? 'active';
  const data = await withOrg(async (tx) => {
    const q = tx.select({ x: shipments, tender: tenders.number, po: purchaseOrders.number, supplier: suppliers.name, lines: sql<number>`(select count(*) from shipment_lines l where l.shipment_id = ${shipments.id})`.mapWith(Number) })
      .from(shipments).leftJoin(tenders, eq(tenders.id, shipments.tenderId)).leftJoin(purchaseOrders, eq(purchaseOrders.id, shipments.poId)).leftJoin(suppliers, eq(suppliers.id, shipments.supplierId));
    const rows = await (filter === 'all' ? q : filter === 'active' ? q.where(notInArray(shipments.status, DONE)) : q.where(eq(shipments.status, filter)))
      .orderBy(sql`${shipments.eta} is null, ${shipments.eta} asc`, desc(shipments.id)).limit(200);
    return {
      rows,
      tenderOpts: await tx.select({ id: tenders.id, number: tenders.number, title: tenders.title }).from(tenders).where(notInArray(tenders.status, ['lost', 'cancelled', 'completed'])).orderBy(desc(tenders.id)).limit(100),
      poOpts: await tx.select({ id: purchaseOrders.id, number: purchaseOrders.number, supplierId: purchaseOrders.supplierId }).from(purchaseOrders).where(inArray(purchaseOrders.status, ['approved', 'ordered', 'partially_received'])).orderBy(desc(purchaseOrders.id)).limit(100),
      supplierOpts: await tx.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(eq(suppliers.active, true)).orderBy(asc(suppliers.name)),
    };
  }, s.actor.organisationId);
  const { rows, tenderOpts, poOpts, supplierOpts } = data;
  const today = diliDay();
  const supplierName = new Map(supplierOpts.map((x) => [x.id, x.name]));

  return (
    <>
      <h1>{tr('Shipments')}</h1>
      <p className="adm-muted">{tr('Imported goods on the way, from order to arrival. Logistics is told when one is more than a few days past its expected arrival.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={filter} aria-label={tr('Status')}>
          <option value="active">{tr('Still on the way')}</option>
          <option value="all">{tr('All shipments')}</option>
          {SHIPMENT_STATUSES.map((st) => <option key={st} value={st}>{tr.msg(SHIPMENT_LABELS[st])}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Method')}</th><th>{tr('For')}</th><th>{tr('Supplier')}</th><th>{tr('Expected')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ x, tender, po, supplier, lines }) => {
              const late = x.eta && x.eta < today && !DONE.includes(x.status);
              return (
                <tr key={x.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/shipments/${x.id}`}>{x.number}</a><div className="adm-sub">{lines === 1 ? tr('{n} line', { n: 1 }) : tr('{n} lines', { n: lines })} · {tr('added {date}', { date: fmtDate(x.createdAt, tr.lang) })}</div></td>
                  <td>{tr.msg(METHOD[x.method] ?? x.method)}{(x.carrier || x.reference) && <div className="adm-sub">{[x.carrier, x.reference, x.container].filter(Boolean).join(' · ')}</div>}</td>
                  <td>
                    {tender && x.tenderId && <div>{canTenders(s.actor) ? <a href={`/staff/tenders/${x.tenderId}`}>{tender}</a> : tender}</div>}
                    {po && x.poId && <div><a href={`/staff/purchasing/orders/${x.poId}`}>{po}</a></div>}
                    {!tender && !po && <span className="adm-muted">{tr('Stock')}</span>}
                  </td>
                  <td>{supplier ?? <span className="adm-muted">—</span>}{x.origin && <div className="adm-sub">{tr('from {origin}', { origin: x.origin })}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(x.eta, tr.lang)}{late && <div><span className="adm-pill bad">{tr('Late')}</span></div>}{x.delayNote && <div className="adm-sub">{x.delayNote}</div>}</td>
                  <td><span className={`adm-pill ${SHIP_PILL[x.status] ?? ''}`}>{tr.msg(SHIPMENT_LABELS[x.status as ShipmentStatus] ?? x.status)}</span></td>
                </tr>
              );
            })}
            {!rows.length && <EmptyRows cols={6}>{filter === 'active' ? tr('Nothing on the way.') : tr('No shipments with this status.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <section id="new" className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Add a shipment')}</h2>
        <form action={createShipmentAction}>
          <div className="adm-filters">
            <label>{tr('For tender')}
              <select name="tenderId" defaultValue={sp.tender ?? ''}><option value="">{tr('No tender')}</option>{tenderOpts.map((t) => <option key={t.id} value={t.id}>{t.number} · {t.title}</option>)}</select>
            </label>
            <label>{tr('Purchase order')}
              <select name="poId" defaultValue=""><option value="">{tr('No purchase order')}</option>{poOpts.map((p) => <option key={p.id} value={p.id}>{p.number}{supplierName.get(p.supplierId) ? ` · ${supplierName.get(p.supplierId)}` : ''}</option>)}</select>
            </label>
            <label>{tr('Supplier')}
              <select name="supplierId" defaultValue=""><option value="">{tr('Not set')}</option>{supplierOpts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </label>
          </div>
          <div className="adm-filters">
            <label>{tr('Method')} <select name="method" defaultValue="sea"><option value="sea">{tr('Sea')}</option><option value="air">{tr('Air')}</option><option value="courier">{tr('Courier')}</option></select></label>
            <label>{tr('Origin')} <small>{tr('Country code')}</small><input name="origin" maxLength={2} placeholder="CN" style={{ minWidth: 0, width: 100 }} /></label>
            <label>{tr('Carrier')} <input name="carrier" /></label>
            <label>{tr('Bill of lading, waybill or tracking no.')} <input name="reference" /></label>
            <label>{tr('Container')} <input name="container" /></label>
            <label>{tr('Expected arrival')} <input name="eta" type="date" /></label>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('What’s in it')}</th><th>{tr('Quantity')}</th></tr></thead>
              <tbody>
                {Array.from({ length: LINE_ROWS }, (_, i) => (
                  <tr key={i}>
                    <td><input name={`desc_${i}`} aria-label={tr('Line {n} description', { n: i + 1 })} placeholder={i === 0 ? tr('Navy polo shirts, embroidered') : ''} /></td>
                    <td><input name={`qty_${i}`} type="number" min={0} aria-label={tr('Line {n} quantity', { n: i + 1 })} style={{ width: 110 }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 12 }}><button className="adm-btn">{tr('Add shipment')}</button></div>
        </form>
      </section>
    </>
  );
}
