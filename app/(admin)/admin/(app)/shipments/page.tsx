import type { Metadata } from 'next';
import { canTenders } from '../access';
import { asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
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

export const metadata: Metadata = { title: 'Shipments' };
const LINE_ROWS = 6; // matches the action
const DONE = ['received', 'delivered_to_client'];

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<{ status?: string; tender?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'shipment.manage')) return <NotAllowed />;
  const sp = await searchParams;
  const filter = sp.status ?? 'active';
  const data = await withOrg(async (tx) => {
    const q = tx.select({ x: shipments, tender: tenders.number, po: purchaseOrders.number, supplier: suppliers.name, lines: sql<number>`(select count(*) from shipment_lines l where l.shipment_id = ${shipments.id})::int` })
      .from(shipments).leftJoin(tenders, eq(tenders.id, shipments.tenderId)).leftJoin(purchaseOrders, eq(purchaseOrders.id, shipments.poId)).leftJoin(suppliers, eq(suppliers.id, shipments.supplierId));
    const rows = await (filter === 'all' ? q : filter === 'active' ? q.where(notInArray(shipments.status, DONE)) : q.where(eq(shipments.status, filter)))
      .orderBy(sql`${shipments.eta} asc nulls last`, desc(shipments.id)).limit(200);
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
      <h1>Shipments</h1>
      <p className="adm-muted">Imported goods on the way, from order to arrival. Logistics is told when one is more than a few days past its expected arrival.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={filter} aria-label="Status">
          <option value="active">Still on the way</option>
          <option value="all">All shipments</option>
          {SHIPMENT_STATUSES.map((st) => <option key={st} value={st}>{SHIPMENT_LABELS[st]}</option>)}
        </select>
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Method</th><th>For</th><th>Supplier</th><th>Expected</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map(({ x, tender, po, supplier, lines }) => {
              const late = x.eta && x.eta < today && !DONE.includes(x.status);
              return (
                <tr key={x.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/shipments/${x.id}`}>{x.number}</a><div className="adm-sub">{lines} line{lines === 1 ? '' : 's'} · added {fmtDate(x.createdAt)}</div></td>
                  <td>{METHOD[x.method] ?? x.method}{(x.carrier || x.reference) && <div className="adm-sub">{[x.carrier, x.reference, x.container].filter(Boolean).join(' · ')}</div>}</td>
                  <td>
                    {tender && x.tenderId && <div>{canTenders(s.actor) ? <a href={`/admin/tenders/${x.tenderId}`}>{tender}</a> : tender}</div>}
                    {po && x.poId && <div><a href={`/admin/purchasing/orders/${x.poId}`}>{po}</a></div>}
                    {!tender && !po && <span className="adm-muted">Stock</span>}
                  </td>
                  <td>{supplier ?? <span className="adm-muted">—</span>}{x.origin && <div className="adm-sub">from {x.origin}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(x.eta)}{late && <div><span className="adm-pill bad">Late</span></div>}{x.delayNote && <div className="adm-sub">{x.delayNote}</div>}</td>
                  <td><span className={`adm-pill ${SHIP_PILL[x.status] ?? ''}`}>{SHIPMENT_LABELS[x.status as ShipmentStatus] ?? x.status}</span></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={6} className="adm-muted">{filter === 'active' ? 'Nothing on the way.' : 'No shipments with this status.'}</td></tr>}
          </tbody>
        </table>
      </div>

      <section id="new" className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>Add a shipment</h2>
        <form action={createShipmentAction}>
          <div className="adm-filters">
            <label>For tender
              <select name="tenderId" defaultValue={sp.tender ?? ''}><option value="">No tender</option>{tenderOpts.map((t) => <option key={t.id} value={t.id}>{t.number} · {t.title}</option>)}</select>
            </label>
            <label>Purchase order
              <select name="poId" defaultValue=""><option value="">No purchase order</option>{poOpts.map((p) => <option key={p.id} value={p.id}>{p.number}{supplierName.get(p.supplierId) ? ` · ${supplierName.get(p.supplierId)}` : ''}</option>)}</select>
            </label>
            <label>Supplier
              <select name="supplierId" defaultValue=""><option value="">Not set</option>{supplierOpts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            </label>
          </div>
          <div className="adm-filters">
            <label>Method <select name="method" defaultValue="sea"><option value="sea">Sea</option><option value="air">Air</option><option value="courier">Courier</option></select></label>
            <label>Origin <small>Country code</small><input name="origin" maxLength={2} placeholder="CN" style={{ minWidth: 0, width: 100 }} /></label>
            <label>Carrier <input name="carrier" /></label>
            <label>Bill of lading, waybill or tracking no. <input name="reference" /></label>
            <label>Container <input name="container" /></label>
            <label>Expected arrival <input name="eta" type="date" /></label>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>What’s in it</th><th>Quantity</th></tr></thead>
              <tbody>
                {Array.from({ length: LINE_ROWS }, (_, i) => (
                  <tr key={i}>
                    <td><input name={`desc_${i}`} aria-label={`Line ${i + 1} description`} placeholder={i === 0 ? 'Navy polo shirts, embroidered' : ''} /></td>
                    <td><input name={`qty_${i}`} type="number" min={0} aria-label={`Line ${i + 1} quantity`} style={{ width: 110 }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 12 }}><button className="adm-btn">Add shipment</button></div>
        </form>
      </section>
    </>
  );
}
