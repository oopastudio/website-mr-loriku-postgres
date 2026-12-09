import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { docketForPrint } from '@/modules/orders/fulfilment';
import { returns } from '@/modules/orders/schema';
import { cancelDocketAction, dispatchDocketAction } from '../actions';
import { Flash } from '../../Flash';
import { canDockets, canReturns } from '../../access';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { DOCKET_PILL, DOCKET_STATUS, EXCEPTION } from '../data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { statusLabel } from '../../labels';
import { canReleaseUnpaid, owedCents, releasedCents } from '@/modules/orders/unpaid';
import { UnpaidNotice } from '../../orders/UnpaidNotice';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Delivery docket') }; }
const CONDITION: Record<string, string> = { all_correct: 'Everything correct', short: 'Something missing or refused', damaged: 'Something damaged' };
/** Only images the signing page made are shown. */
const isImage = (src: string | null | undefined): src is string => !!src && /^data:image\/(png|jpeg|webp);base64,/.test(src);

export default async function DocketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canDockets(s.actor)) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const data = await withOrg(async (tx) => {
    const p = await docketForPrint(tx, id);
    if (!p) return null;
    const ids = [p.docket.createdBy, p.docket.dispatchedBy, p.docket.recordedBy].filter((x): x is number => !!x);
    const people = new Map((ids.length ? await tx.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, ids)) : []).map((r) => [r.id, r.name]));
    const rets = await tx.select({ id: returns.id, number: returns.number, status: returns.status }).from(returns).where(eq(returns.docketId, id));
    // (Han, 3 Dec 2026: unpaid orders don't leave)
    const unpaid = p.order.status === 'open' && (p.docket.status === 'draft' || p.docket.status === 'dispatched') ? { owed: await owedCents(tx, p.order), released: await releasedCents(tx, p.order) } : null;
    return { ...p, people, rets, unpaid };
  }, s.actor.organisationId);
  if (!data) notFound();
  const { docket: d, order: o, company } = data;
  const delivered = d.status === 'delivered' || d.status === 'delivered_with_exceptions';
  const canPack = can(s.actor, 'order.pick_pack_dispatch');

  return (
    <>
      <p><a className="adm-back" href="/staff/dockets">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{d.number}</h1>
          <div className="adm-sub">{tr('For')} <a href={`/staff/orders/${o.id}`}>{o.number}</a> · {tr('drafted {when}', { when: fmtDate(d.createdAt, tr.lang) })}{data.people.get(d.createdBy) && ` ${tr('by {name}', { name: data.people.get(d.createdBy) ?? '' })}`}</div>
        </div>
        <div className="adm-row">
          <a className="adm-btn ghost small" href={`/staff/dockets/${d.id}/print`}>{tr('Print docket')}</a>
          {d.status === 'dispatched' && can(s.actor, 'delivery.record') && <a className="adm-btn small" href={`/staff/dockets/${d.id}/sign`}>{tr('Sign for delivery')}</a>}
          <span className={`adm-pill ${DOCKET_PILL[d.status] ?? ''}`}>{DOCKET_STATUS[d.status] ? tr.msg(DOCKET_STATUS[d.status]) : d.status}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {data.unpaid && <UnpaidNotice tr={tr} orderId={o.id} owed={data.unpaid.owed} released={data.unpaid.released} step="docket" canRelease={canReleaseUnpaid(s.actor, o.locationId)} back={`/staff/dockets/${d.id}`} />}

      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th>{tr('Lot')}</th>{delivered && <th>{tr('At delivery')}</th>}</tr></thead>
            <tbody>
              {data.lines.map(({ dl, l, lotCodes }) => (
                <tr key={dl.id}>
                  <td className="adm-wrap">{l.title}<div className="adm-sub">{l.sku}</div></td>
                  <td className="adm-num">{dl.quantity}</td>
                  <td>{lotCodes.length ? lotCodes.map((c) => <code key={c}>{c} </code>) : <span className="adm-muted">{d.status === 'draft' ? tr('Chosen at dispatch') : '—'}</span>}</td>
                  {delivered && <td>{dl.exceptionType ? <><span className="adm-pill bad">{dl.exceptionQuantity} {tr.msg(EXCEPTION[dl.exceptionType]?.toLowerCase() ?? dl.exceptionType)}</span>{dl.note && <div className="adm-sub">{dl.note}</div>}</> : <span className="adm-pill ok">{tr('Received')}</span>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Delivery')}</h2>
          <p>
            {company?.name ?? o.customerName}{o.customerPhone && <><br />{phone(o.customerPhone)}</>}
            {d.clientPo && <><br /><span className="adm-sub">{tr('Their PO {po}', { po: d.clientPo })}</span></>}
          </p>
          <p style={{ whiteSpace: 'pre-line' }}>{d.deliveryAddress ?? <span className="adm-muted">{tr('No address on the docket.')}</span>}</p>
          <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Packages')}</span><b>{d.packages}</b></div>
          {d.dispatchedAt && <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Dispatched')}</span><b>{fmtDate(d.dispatchedAt, tr.lang)}</b></div>}
          {d.dispatchedBy && <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('By')}</span><b>{data.people.get(d.dispatchedBy)}</b></div>}
          {d.vehicle && <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Vehicle')}</span><b>{d.vehicle}</b></div>}

          {d.status === 'draft' && canPack && (
            <>
              <h2>{tr('Dispatch')}</h2>
              <form action={dispatchDocketAction} className="adm-form">
                <input type="hidden" name="docketId" value={d.id} />
                <label>{tr('Vehicle or driver')} <input name="vehicle" maxLength={60} placeholder={tr('For example: Hilux 12-345 or Tomás')} /></label>
                <div><button className="adm-btn">{tr('Dispatch docket')}</button></div>
              </form>
              <form action={cancelDocketAction} style={{ marginTop: 12 }}>
                <input type="hidden" name="docketId" value={d.id} />
                <button className="adm-btn danger small">{tr('Cancel docket')}</button>
              </form>
            </>
          )}
          {data.rets.length > 0 && <><h2>{tr('Returns')}</h2>{data.rets.map((r) => <p key={r.id} style={{ margin: '0 0 4px' }}>{canReturns(s.actor) ? <a href={`/staff/customer-returns/${r.id}`}>{r.number}</a> : r.number} <span className="adm-sub">{statusLabel(tr, r.status)}</span></p>)}</>}
        </aside>
      </div>

      {delivered && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Proof of delivery')}</h2>
          <div className="adm-grid">
            <div><div className="adm-sub">{tr('Received by')}</div><b>{d.receivedByName}</b></div>
            <div><div className="adm-sub">{tr('Signed')}</div><b>{fmtDate(d.deliveredAt, tr.lang)}</b></div>
            {d.recordedBy && <div><div className="adm-sub">{tr('Recorded by')}</div><b>{data.people.get(d.recordedBy)}</b></div>}
            {d.condition && <div><div className="adm-sub">{tr('Condition')}</div><b>{CONDITION[d.condition] ? tr.msg(CONDITION[d.condition]) : d.condition}</b></div>}
          </div>
          {d.notes && <p style={{ whiteSpace: 'pre-line' }}>{d.notes}</p>}
          <h3>{tr('Signature')}</h3>
          {isImage(d.signature) ? (
            <img src={d.signature} alt={tr('Signature of {name}', { name: d.receivedByName ?? tr('the receiver') })} style={{ maxWidth: 360, width: '100%', border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }} />
          ) : <p className="adm-muted">{tr('No signature image.')}</p>}
          {d.photos.filter(isImage).length > 0 && (
            <>
              <h3>{tr('Photos')}</h3>
              <div className="adm-row" style={{ flexWrap: 'wrap', gap: 12 }}>
                {d.photos.filter(isImage).map((src, i) => (
                  <img key={i} src={src} alt={tr('Delivery photo {n}', { n: i + 1 })} style={{ width: '100%', maxWidth: 320, borderRadius: 8, border: '1px solid var(--line)' }} />
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
