import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { lots } from '@/modules/inventory/schema';
import { transferLines, transfers } from '@/modules/purchasing/schema';
import { transferStepAction } from '../../../purchasing/actions';
import { itemNames, label } from '../../../purchasing/data';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { fmtDate, listLocations } from '../../../data';
import { TR_PILL } from '../pills';
import { canTransfers } from '../../../access';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Transfer') };
}

export default async function TransferPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canTransfers(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [t] = await tx.select().from(transfers).where(eq(transfers.id, id));
    if (!t || t.originId == null) return null;
    const lines = await tx.select({ l: transferLines, lot: lots.code }).from(transferLines).leftJoin(lots, eq(lots.id, transferLines.lotId)).where(eq(transferLines.transferId, id)).orderBy(asc(transferLines.id));
    return { t, lines, names: await itemNames(tx, lines.map((x) => x.l.stockItemId)) };
  }, orgId);
  if (!data) notFound();
  const { t, lines, names } = data;
  const locations = await listLocations(orgId);
  const code = (lid: number | null) => locations.find((l) => l.id === lid)?.code;
  const step = (name: string, text: string, cls = 'adm-btn') => (
    <form action={transferStepAction}><input type="hidden" name="transferId" value={id} /><input type="hidden" name="step" value={name} /><button className={cls}>{text}</button></form>
  );
  const canSend = can(s.actor, 'transfer.create', { locationId: t.originId });
  const receiving = ['in_transit', 'partially_received'].includes(t.status) && can(s.actor, 'transfer.receive', { locationId: t.destinationId });
  const due = (l: (typeof lines)[number]['l']) => Math.max(0, l.quantity - l.accepted - l.rejected - l.cancelled);

  return (
    <>
      <p><a className="adm-back" href="/admin/inventory/transfers">{tr('Back')}</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{t.number}</h1><div className="adm-sub">{tr('{from} to {to}', { from: code(t.originId) ?? '', to: code(t.destinationId) ?? '' })}{t.note && ` · ${t.note}`} · {tr('created {date}', { date: fmtDate(t.createdAt, tr.lang) })}</div></div>
        <span className={`adm-pill ${TR_PILL[t.status] ?? ''}`}>{tr.msg(label(t.status))}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <form action={transferStepAction}>
        <input type="hidden" name="transferId" value={id} /><input type="hidden" name="step" value="receive" />
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th>{tr('Lot')}</th><th className="adm-num">{tr('Sent')}</th><th className="adm-num">{tr('Received')}</th><th className="adm-num">{tr('Damaged')}</th>{receiving && <><th>{tr('Accept')}</th><th>{tr('Damaged')}</th><th>{tr('Not coming')}</th></>}</tr></thead>
            <tbody>
              {lines.map(({ l, lot }) => { const n = names.get(l.stockItemId); const d = due(l); return (
                <tr key={l.id}>
                  <td>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></td>
                  <td><code>{lot}</code></td>
                  <td className="adm-num">{l.quantity}</td>
                  <td className="adm-num">{l.accepted}</td>
                  <td className="adm-num">{l.rejected || ''}</td>
                  {receiving && (
                    <>
                      <td><input type="hidden" name="lineId" value={l.id} /><input name={`accept_${l.id}`} type="number" min={0} defaultValue={d} aria-label={tr('Accept')} style={{ width: 80 }} /></td>
                      <td><input name={`reject_${l.id}`} type="number" min={0} defaultValue={0} aria-label={tr('Damaged')} style={{ width: 80 }} /></td>
                      <td><input name={`cancel_${l.id}`} type="number" min={0} defaultValue={0} aria-label={tr('Not coming')} style={{ width: 80 }} /></td>
                    </>
                  )}
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        {receiving && <p className="adm-muted">{tr('Damaged units go to damaged stock at {to}; units not coming go back to available at {from}.', { to: code(t.destinationId) ?? '', from: code(t.originId) ?? '' })}</p>}
        {receiving && <button className="adm-btn">{tr('Record receipt')}</button>}
      </form>
      <div className="adm-row" style={{ marginTop: 16 }}>
        {t.status === 'draft' && canSend && step('ready', tr('Set aside'))}
        {t.status === 'ready' && canSend && step('ship', tr('Mark as shipped'))}
        {['draft', 'ready'].includes(t.status) && canSend && step('cancel', tr('Cancel transfer'), 'adm-btn danger ghost')}
      </div>
    </>
  );
}
