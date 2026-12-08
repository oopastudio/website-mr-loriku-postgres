import type { Metadata } from 'next';
import { canTenders } from '../../access';
import { notFound } from 'next/navigation';
import { asc, eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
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
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Shipment') };
}

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'shipment.manage')) return <NotAllowed />;
  const tr = await staffTr();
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
    return { title: l.description ?? tr('Item'), sub: '' };
  };

  return (
    <>
      <p><a className="adm-back" href="/staff/shipments">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{x.number}</h1>
          <div className="adm-sub">{[tr.msg(METHOD[x.method] ?? x.method), x.carrier, x.reference, x.container && tr('container {container}', { container: x.container }), x.origin && tr('from {origin}', { origin: x.origin })].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="adm-row">
          {late && <span className="adm-pill bad">{tr('Late')}</span>}
          <span className={`adm-pill ${SHIP_PILL[x.status] ?? ''}`}>{tr.msg(SHIPMENT_LABELS[status] ?? x.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {x.delayNote && <p className="adm-msg info">{tr('Delay: {note}', { note: x.delayNote })}</p>}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Quantity')}</th></tr></thead>
              <tbody>
                {lines.map((l) => { const n = lineName(l); return <tr key={l.id}><td>{n.title}{n.sub && <div className="adm-sub">{n.sub}</div>}{l.description && n.title !== l.description && <div className="adm-sub">{l.description}</div>}</td><td className="adm-num">{l.quantity}</td></tr>; })}
                {!lines.length && <EmptyRows cols={2}>{tr('No lines recorded.')}</EmptyRows>}
              </tbody>
            </table>
          </div>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Progress')}</h2>
            <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 4 }}>
              {SHIPMENT_STATUSES.map((st, i) => (
                <li key={st} className={i > at ? 'adm-muted' : undefined}>
                  {i === at ? <b>{tr.msg(SHIPMENT_LABELS[st])}</b> : tr.msg(SHIPMENT_LABELS[st])}
                  {x.dates[st] ? <span className="adm-sub"> · {fmtDay(x.dates[st], tr.lang)}</span> : i < at ? <span className="adm-sub"> · {tr('skipped')}</span> : null}
                </li>
              ))}
            </ol>
          </section>

          {x.documents.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>{tr('Documents')}</h2>
              {x.documents.map((d, i) => <p key={i} style={{ margin: '0 0 4px' }}>{d.kind}: <a href={d.file} style={{ overflowWrap: 'anywhere' }}>{d.file}</a></p>)}
            </section>
          )}
        </div>

        <aside style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
            <p style={{ margin: '0 0 4px' }}>{tr('Expected arrival:')} <b>{fmtDay(x.eta, tr.lang)}</b></p>
            {tender && x.tenderId && <p style={{ margin: '0 0 4px' }}>{tr('Tender:')} {canTenders(s.actor) ? <a href={`/staff/tenders/${x.tenderId}`}>{tender}</a> : tender} <span className="adm-sub">{tenderTitle}</span></p>}
            {po && x.poId && <p style={{ margin: '0 0 4px' }}>{tr('Purchase order:')} <a href={`/staff/purchasing/orders/${x.poId}`}>{po}</a></p>}
            {supplier && x.supplierId && <p style={{ margin: '0 0 4px' }}>{tr('Supplier:')} <a href={`/staff/purchasing/suppliers/${x.supplierId}`}>{supplier}</a></p>}
            <p className="adm-sub" style={{ margin: 0 }}>{tr('Added {date}', { date: fmtDate(x.createdAt, tr.lang) })}</p>
          </section>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Record an update')}</h2>
            <form action={advanceShipmentAction} className="adm-form">
              <input type="hidden" name="shipmentId" value={x.id} />
              {later.length > 0 && (
                <>
                  <label>{tr('Move to')} <small>{tr('Shipments move forward only.')}</small>
                    <select name="status" defaultValue="">{/* keep the stage unless chosen, so adding a document doesn’t move it (29 Nov test, M9) */}
                      <option value="">{tr('Keep as {status}', { status: tr.msg(SHIPMENT_LABELS[status] ?? '').toLowerCase() })}</option>
                      {later.map((st) => <option key={st} value={st}>{tr.msg(SHIPMENT_LABELS[st])}</option>)}
                    </select>
                  </label>
                  <label>{tr('On')} <input name="on" type="date" max={today} defaultValue={today} /></label>
                </>
              )}
              {!done && <label>{tr('Expected arrival')} <input name="eta" type="date" defaultValue={x.eta ?? ''} /></label>}
              {!done && <label>{tr('Reason for delay')} <small>{tr('Needed if the arrival date moves later.')}</small><input name="delayNote" /></label>}
              <label>{tr('Add a document')} <small>{tr('Kind, then a link to the file')}</small>
                <input name="docKind" placeholder={tr('Bill of lading')} aria-label={tr('Document kind')} />
              </label>
              <input name="docFile" placeholder={tr('Link to the file')} aria-label={tr('Document file link')} />
              <div><button className="adm-btn">{tr('Save update')}</button></div>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
