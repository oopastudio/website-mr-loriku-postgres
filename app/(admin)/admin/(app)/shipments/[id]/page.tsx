import type { Metadata } from 'next';
import { canTenders } from '../../access';
import { notFound } from 'next/navigation';
import { asc, eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { diliDay } from '@/modules/platform/fx';
import { poLines, purchaseOrders, suppliers } from '@/modules/purchasing/schema';
import { SHIPMENT_LABELS, SHIPMENT_STATUSES, type ShipmentStatus } from '@/modules/tenders/service';
import { shipmentLines, shipments, tenders } from '@/modules/tenders/schema';
import { advanceShipmentAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { itemNames } from '../../purchasing/data';
import { fmtDay, METHOD, SHIP_PILL } from '../data';

export const metadata: Metadata = { title: 'Shipment' };

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'shipment.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ x: shipments, tender: tenders.number, tenderTitle: tenders.title, po: purchaseOrders.number, supplier: suppliers.name })
      .from(shipments).leftJoin(tenders, eq(tenders.id, shipments.tenderId)).leftJoin(purchaseOrders, eq(purchaseOrders.id, shipments.poId)).leftJoin(suppliers, eq(suppliers.id, shipments.supplierId))
      .where(eq(shipments.id, id));
    if (!row) return null;
    const lines = await tx.select().from(shipmentLines).where(eq(shipmentLines.shipmentId, id)).orderBy(asc(shipmentLines.id));
    const poLineIds = lines.map((l) => l.poLineId).filter((v): v is number => v != null);
    const variantIds = lines.map((l) => l.variantId).filter((v): v is number => v != null);
    const pls = poLineIds.length ? await tx.select({ id: poLines.id, stockItemId: poLines.stockItemId }).from(poLines).where(inArray(poLines.id, poLineIds)) : [];
    const vs = variantIds.length ? await tx.select({ id: variants.id, product: products.title, variant: variants.title, sku: variants.sku }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, variantIds)) : [];
    return { ...row, lines, pls, vs, items: await itemNames(tx, pls.map((p) => p.stockItemId)) };
  }, s.actor.organisationId);
  if (!data) notFound();
  const { x, tender, tenderTitle, po, supplier, lines, pls, vs, items } = data;
  const status = x.status as ShipmentStatus;
  const at = SHIPMENT_STATUSES.indexOf(status);
  const later = SHIPMENT_STATUSES.slice(at + 1);
  const done = status === 'received' || status === 'delivered_to_client';
  const today = diliDay();
  const late = x.eta && x.eta < today && !done;
  const plItem = new Map(pls.map((p) => [p.id, items.get(p.stockItemId)]));
  const variant = new Map(vs.map((v) => [v.id, v]));
  const lineName = (l: (typeof lines)[number]) => {
    const it = l.poLineId ? plItem.get(l.poLineId) : undefined;
    if (it) return { title: it.product, sub: [it.variant, it.sku].filter(Boolean).join(' · ') };
    const v = l.variantId ? variant.get(l.variantId) : undefined;
    if (v) return { title: v.product, sub: [v.variant, v.sku].filter(Boolean).join(' · ') };
    return { title: l.description ?? 'Item', sub: '' };
  };

  return (
    <>
      <p><a href="/admin/shipments">← Shipments</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{x.number}</h1>
          <div className="adm-sub">{[METHOD[x.method] ?? x.method, x.carrier, x.reference, x.container && `container ${x.container}`, x.origin && `from ${x.origin}`].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="adm-row">
          {late && <span className="adm-pill bad">Late</span>}
          <span className={`adm-pill ${SHIP_PILL[x.status] ?? ''}`}>{SHIPMENT_LABELS[status] ?? x.status}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {x.delayNote && <p className="adm-msg info">Delay: {x.delayNote}</p>}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 20 }}>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Item</th><th className="adm-num">Quantity</th></tr></thead>
              <tbody>
                {lines.map((l) => { const n = lineName(l); return <tr key={l.id}><td>{n.title}{n.sub && <div className="adm-sub">{n.sub}</div>}{l.description && n.title !== l.description && <div className="adm-sub">{l.description}</div>}</td><td className="adm-num">{l.quantity}</td></tr>; })}
                {!lines.length && <tr><td colSpan={2} className="adm-muted">No lines recorded.</td></tr>}
              </tbody>
            </table>
          </div>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Progress</h2>
            <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4 }}>
              {SHIPMENT_STATUSES.map((st, i) => (
                <li key={st} className={i > at ? 'adm-muted' : undefined}>
                  {i === at ? <b>{SHIPMENT_LABELS[st]}</b> : SHIPMENT_LABELS[st]}
                  {x.dates[st] ? <span className="adm-sub"> · {fmtDay(x.dates[st])}</span> : i < at ? <span className="adm-sub"> · skipped</span> : null}
                </li>
              ))}
            </ol>
          </section>

          {x.documents.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>Documents</h2>
              {x.documents.map((d, i) => <p key={i} style={{ margin: '0 0 4px' }}>{d.kind}: <a href={d.file} style={{ overflowWrap: 'anywhere' }}>{d.file}</a></p>)}
            </section>
          )}
        </div>

        <aside style={{ display: 'grid', gap: 20 }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Details</h2>
            <p style={{ margin: '0 0 4px' }}>Expected arrival: <b>{fmtDay(x.eta)}</b></p>
            {tender && x.tenderId && <p style={{ margin: '0 0 4px' }}>Tender: {canTenders(s.actor) ? <a href={`/admin/tenders/${x.tenderId}`}>{tender}</a> : tender} <span className="adm-sub">{tenderTitle}</span></p>}
            {po && x.poId && <p style={{ margin: '0 0 4px' }}>Purchase order: <a href={`/admin/purchasing/orders/${x.poId}`}>{po}</a></p>}
            {supplier && x.supplierId && <p style={{ margin: '0 0 4px' }}>Supplier: <a href={`/admin/purchasing/suppliers/${x.supplierId}`}>{supplier}</a></p>}
            <p className="adm-sub" style={{ margin: 0 }}>Added {fmtDate(x.createdAt)}</p>
          </section>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Record an update</h2>
            <form action={advanceShipmentAction} className="adm-form">
              <input type="hidden" name="shipmentId" value={x.id} />
              {later.length > 0 && (
                <>
                  <label>Move to <small>Shipments move forward only.</small>
                    <select name="status" defaultValue={later[0]}>
                      <option value="">Keep as {SHIPMENT_LABELS[status]?.toLowerCase()}</option>
                      {later.map((st) => <option key={st} value={st}>{SHIPMENT_LABELS[st]}</option>)}
                    </select>
                  </label>
                  <label>On <input name="on" type="date" max={today} defaultValue={today} /></label>
                </>
              )}
              {!done && <label>Expected arrival <input name="eta" type="date" defaultValue={x.eta ?? ''} /></label>}
              {!done && <label>Reason for delay <small>Needed if the arrival date moves later.</small><input name="delayNote" /></label>}
              <label>Add a document <small>Kind, then a link to the file</small>
                <input name="docKind" placeholder="Bill of lading" aria-label="Document kind" />
              </label>
              <input name="docFile" placeholder="Link to the file" aria-label="Document file link" />
              <div><button className="adm-btn">Save update</button></div>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
