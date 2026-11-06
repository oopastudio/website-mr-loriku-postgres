import type { Metadata } from 'next';
import { money as fmtMoney } from '@/lib/format';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { decide } from '@/lib/permissions';
import type { Permission } from '@/lib/permissions/matrix';
import { approvalRequests } from '@/modules/approvals/schema';
import { recentRequestsBy, TYPES } from '@/modules/approvals/service';
import { staff } from '@/modules/identity/schema';
import { tills } from '@/modules/sales/schema';
import { decideAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { fmtDate } from '../../data';
import { label } from '../../purchasing/data';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Approval') };
}
const money = (c: number | null | undefined) => (c == null ? '—' : fmtMoney(c / 100));
const PILL: Record<string, string> = { pending: 'warn', approved: 'ok', approved_with_changes: 'ok', completed: 'ok', rejected: 'bad' };

export default async function ApprovalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ r: approvalRequests, by: staff.name, till: tills.code }).from(approvalRequests).leftJoin(staff, eq(staff.id, approvalRequests.requestedBy)).leftJoin(tills, eq(tills.id, approvalRequests.tillId)).where(eq(approvalRequests.id, id));
    if (!row) return null;
    const [decider] = row.r.decidedBy ? await tx.select({ name: staff.name }).from(staff).where(eq(staff.id, row.r.decidedBy)) : [];
    return { ...row, decider: decider?.name, recent: await recentRequestsBy(tx, row.r.requestedBy, id) };
  }, orgId);
  if (!data) notFound();
  const r = data.r;
  const approver = r.requestedBy !== s.staff.id && decide(s.actor, r.permission as Permission, { locationId: r.locationId }).outcome === 'allow';
  if (!approver && r.requestedBy !== s.staff.id) notFound();
  const details = r.details as Record<string, unknown>;
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/admin/approvals">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{tr.msg(TYPES[r.type as keyof typeof TYPES]?.label ?? r.type)} · {r.number}</h1>
          <div className="adm-sub">{tr('Asked by {name}', { name: data.by ?? '' })} {data.till && tr('on {till}', { till: data.till })} · {fmtDate(r.createdAt, tr.lang)}</div>
        </div>
        <span className={`adm-pill ${PILL[r.status] ?? ''}`}>{tr.msg(r.status.replace(/_/g, ' '))}</span>
      </div>
      <Flash {...await searchParams} />
      <div className="adm-two">
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Request')}</h2>
          <p style={{ fontSize: 28, fontWeight: 800, margin: '4px 0' }}>{money(r.amountCents)}</p>
          <p><b>{tr('Reason:')}</b> {tr.msg(r.reason)}{r.note && <><br /><b>{tr('Note:')}</b> {r.note}</>}</p>
          <p className="adm-sub">{tr('For {ref} {number}', { ref: tr.msg(label(r.refType)), number: String(details.number ?? r.refId) })}{details.subtotalCents != null && ` · ${tr('sale subtotal {amount}', { amount: money(Number(details.subtotalCents)) })}`}{details.direction ? ` · ${details.direction === 'out' ? tr('cash out') : details.direction === 'in' ? tr('cash in') : `cash ${String(details.direction)}`}` : ''}</p>
          {r.decidedAt && <p><b>{r.status === 'rejected' ? tr('Rejected') : tr('Approved')}</b> {tr('by {name}', { name: data.decider ?? '' })} {r.decidedOnTill && tr('on the till with their PIN')} · {fmtDate(r.decidedAt, tr.lang)}{r.approvedAmountCents != null && r.approvedAmountCents !== r.amountCents && <> · {tr('for {amount}', { amount: money(r.approvedAmountCents) })}</>}{r.decisionNote && <><br />{r.decisionNote}</>}</p>}
          {r.expiresAt && ['approved', 'approved_with_changes'].includes(r.status) && <p className="adm-sub">{tr('Unused approvals expire {date}.', { date: fmtDate(r.expiresAt, tr.lang) })}</p>}
        </div>
        <aside className="adm-card">
          {r.status === 'pending' && approver ? (
            <>
              <h2 style={{ marginTop: 0 }}>{tr('Decide')}</h2>
              <form className="adm-form" action={decideAction}>
                <input type="hidden" name="id" value={r.id} />
                {r.amountCents != null && <label>{tr('Approve a lower amount')} <small>{tr('Optional. Leave blank to approve as asked.')}</small><input name="approvedAmount" inputMode="decimal" placeholder={(r.amountCents / 100).toFixed(2)} /></label>}
                <label>{tr('Note')} <small>{tr('Needed when rejecting.')}</small><input name="note" /></label>
                <div className="adm-row">
                  <button className="adm-btn" name="decision" value="approve">{tr('Approve')}</button>
                  <button className="adm-btn danger" name="decision" value="reject">{tr('Reject')}</button>
                </div>
              </form>
            </>
          ) : <p className="adm-muted">{r.status === 'pending' ? tr('Waiting for a Manager or the Owner.') : tr('Decided.')}</p>}
          <h2>{tr('{name}’s recent requests', { name: data.by ?? '' })}</h2>
          {data.recent.map((x) => <div key={x.id} className="adm-between" style={{ marginBottom: 4 }}><a href={`/admin/approvals/${x.id}`}>{x.number}</a><span className="adm-sub">{tr.msg(TYPES[x.type as keyof typeof TYPES]?.label ?? x.type)} · {money(x.amountCents)} · {tr.msg(x.status.replace(/_/g, ' '))}</span></div>)}
          {!data.recent.length && <p className="adm-muted">{tr('None before this.')}</p>}
        </aside>
      </div>
    </>
  );
}
