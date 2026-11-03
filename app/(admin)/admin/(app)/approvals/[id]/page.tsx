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

export const metadata: Metadata = { title: 'Approval' };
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

  return (
    <>
      <p><a href="/admin/approvals">← Approvals</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{TYPES[r.type as keyof typeof TYPES]?.label ?? r.type} · {r.number}</h1>
          <div className="adm-sub">Asked by {data.by} {data.till && `on ${data.till}`} · {fmtDate(r.createdAt)}</div>
        </div>
        <span className={`adm-pill ${PILL[r.status] ?? ''}`}>{r.status.replace(/_/g, ' ')}</span>
      </div>
      <Flash {...await searchParams} />
      <div className="adm-two">
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>Request</h2>
          <p style={{ fontSize: 28, fontWeight: 800, margin: '4px 0' }}>{money(r.amountCents)}</p>
          <p><b>Reason:</b> {r.reason}{r.note && <><br /><b>Note:</b> {r.note}</>}</p>
          <p className="adm-sub">For {r.refType} {String(details.number ?? r.refId)}{details.subtotalCents != null && ` · sale subtotal ${money(Number(details.subtotalCents))}`}{details.direction ? ` · cash ${String(details.direction)}` : ''}</p>
          {r.decidedAt && <p><b>{r.status === 'rejected' ? 'Rejected' : 'Approved'}</b> by {data.decider} {r.decidedOnTill && 'on the till with their PIN'} · {fmtDate(r.decidedAt)}{r.approvedAmountCents != null && r.approvedAmountCents !== r.amountCents && <> · for {money(r.approvedAmountCents)}</>}{r.decisionNote && <><br />{r.decisionNote}</>}</p>}
          {r.expiresAt && ['approved', 'approved_with_changes'].includes(r.status) && <p className="adm-sub">Unused approvals expire {fmtDate(r.expiresAt)}.</p>}
        </div>
        <aside className="adm-card">
          {r.status === 'pending' && approver ? (
            <>
              <h2 style={{ marginTop: 0 }}>Decide</h2>
              <form className="adm-form" action={decideAction}>
                <input type="hidden" name="id" value={r.id} />
                {r.amountCents != null && <label>Approve a lower amount <small>Optional. Leave blank to approve as asked.</small><input name="approvedAmount" inputMode="decimal" placeholder={(r.amountCents / 100).toFixed(2)} /></label>}
                <label>Note <small>Needed when rejecting.</small><input name="note" /></label>
                <div className="adm-row">
                  <button className="adm-btn" name="decision" value="approve">Approve</button>
                  <button className="adm-btn danger" name="decision" value="reject">Reject</button>
                </div>
              </form>
            </>
          ) : <p className="adm-muted">{r.status === 'pending' ? 'Waiting for a Manager or the Owner.' : 'Decided.'}</p>}
          <h2>{data.by}’s recent requests</h2>
          {data.recent.map((x) => <div key={x.id} className="adm-between" style={{ marginBottom: 4 }}><a href={`/admin/approvals/${x.id}`}>{x.number}</a><span className="adm-sub">{x.type} · {money(x.amountCents)} · {x.status.replace(/_/g, ' ')}</span></div>)}
          {!data.recent.length && <p className="adm-muted">None before this.</p>}
        </aside>
      </div>
    </>
  );
}
