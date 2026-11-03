import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { JOB_LABELS, jobCost, nextStatuses, type JobStatus } from '@/modules/orders/jobs';
import { customisationJobs } from '@/modules/orders/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { diliDay } from '@/modules/platform/fx';
import { orderLines, orders } from '@/modules/sales/schema';
import { moveJobAction, saveJobAction, sendProofAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { money, plain } from '../../purchasing/data';

export const metadata: Metadata = { title: 'Customisation job' };
const SERVICE: Record<string, string> = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' };
const PILL: Partial<Record<JobStatus, string>> = { awaiting_artwork: 'warn', proof_sent: 'lim', approved: 'ok', scheduled: 'lim', in_production: 'lim', quality_check: 'warn', done: 'ok', cancelled: 'bad' };
const MOVE: Partial<Record<JobStatus, string>> = { awaiting_artwork: 'Back to waiting for artwork', approved: 'Back to approved', scheduled: 'Schedule', in_production: 'Start production', quality_check: 'Send to quality check', done: 'Mark as done', cancelled: 'Cancel job' };
const fmtDay = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', dateStyle: 'medium' }) : '—');

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string; proof?: string }> }) {
  const s = await requireStaff();
  const seesCost = decide(s.actor, 'cost.view').outcome === 'allow';
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ j: customisationJobs, o: orders }).from(customisationJobs).innerJoin(orders, eq(orders.id, customisationJobs.orderId)).where(eq(customisationJobs.id, id));
    if (!row) return null;
    return {
      ...row,
      lines: await tx.select().from(orderLines).where(eq(orderLines.jobId, id)).orderBy(asc(orderLines.position)),
      people: await tx.select({ id: staff.id, name: staff.name, status: staff.status }).from(staff).orderBy(asc(staff.name)),
      rate: await settingNumber(tx, 'machine_hourly_rate_cents', 1500),
    };
  }, s.actor.organisationId);
  if (!data) notFound();
  const { j, o, lines, people, rate } = data;
  const status = j.status as JobStatus;
  const canChange = can(s.actor, 'customisation.update_status');
  const next = nextStatuses(j.status);
  const operator = people.find((p) => p.id === j.operatorId)?.name;
  const proofOpen = status === 'awaiting_artwork' || status === 'proof_sent';
  // The proof link is shown once, straight after sending: only its hash is stored.
  let proofLink: string | null = null;
  if (sp.proof && /^\/proof\/[A-Za-z0-9_-]+$/.test(sp.proof)) {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    proofLink = host ? `${h.get('x-forwarded-proto') ?? 'https'}://${host}${sp.proof}` : sp.proof;
  }
  const late = j.dueOn && j.dueOn < diliDay() && status !== 'done' && status !== 'cancelled';

  return (
    <>
      <p><a href="/admin/customisation">← Customisation</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{j.number}</h1>
          <div className="adm-sub">{SERVICE[j.service] ?? j.service} · order <a href={`/admin/orders/${o.id}`}>{o.number}</a>{(o.customerName || o.customerPhone) && ` · ${o.customerName ?? o.customerPhone}`}</div>
        </div>
        <div className="adm-row">
          {late && <span className="adm-pill bad">Late</span>}
          <span className={`adm-pill ${PILL[status] ?? ''}`}>{JOB_LABELS[status] ?? j.status}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {proofLink && (
        <div className="adm-msg info">
          Customer link for this proof (shown only now, copy it if you need to send it yourself):<br />
          <a href={proofLink} style={{ overflowWrap: 'anywhere' }}>{proofLink}</a>
        </div>
      )}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 20 }}>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Item</th><th className="adm-num">Qty</th><th>Names to add</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.title}<div className="adm-sub">{l.sku}</div></td>
                    <td className="adm-num">{l.quantity}</td>
                    <td>{l.names?.filter((n) => n.trim()).join(', ') || <span className="adm-muted">None</span>}</td>
                  </tr>
                ))}
                {!lines.length && <tr><td colSpan={3} className="adm-muted">No order lines are linked to this job.</td></tr>}
              </tbody>
            </table>
          </div>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Proof</h2>
            <p style={{ margin: '0 0 4px' }}>Artwork: {j.artwork ? <a href={j.artwork}>{j.artwork}</a> : <span className="adm-muted">not received</span>}</p>
            <p style={{ margin: '0 0 4px' }}>Proof: {j.proof ? <a href={j.proof}>{j.proof}</a> : <span className="adm-muted">not sent</span>}</p>
            <p className="adm-sub" style={{ margin: '0 0 12px' }}>{[j.placement && `Placement: ${j.placement}`, j.colours && `Colours: ${j.colours}`, j.stitchCount != null && `${j.stitchCount.toLocaleString('en-AU')} stitches`].filter(Boolean).join(' · ') || 'No placement, colours or stitch count yet.'}</p>
            {j.proofDecision ? (
              <p className={`adm-msg ${j.proofDecision === 'approved' ? 'ok' : 'bad'}`} style={{ margin: 0 }}>
                The customer {j.proofDecision === 'approved' ? 'approved the proof' : 'asked for changes'} on {fmtDate(j.proofDecidedAt)}.
                {j.proofNote && <><br />Their note: “{j.proofNote}”</>}
              </p>
            ) : status === 'proof_sent' ? <p className="adm-muted" style={{ margin: 0 }}>Waiting for the customer to answer.</p> : null}

            {canChange && proofOpen && (
              <form action={sendProofAction} className="adm-form" style={{ marginTop: 16 }}>
                <input type="hidden" name="jobId" value={j.id} />
                <label>Artwork <small>Link to the customer’s logo file.</small><input name="artwork" defaultValue={j.artwork ?? ''} /></label>
                <label>Proof <small>Link to the mock-up the customer will approve.</small><input name="proof" required defaultValue="" /></label>
                <label>Placement <input name="placement" defaultValue={j.placement ?? ''} placeholder="Left chest" /></label>
                <label>Colours <input name="colours" defaultValue={j.colours ?? ''} /></label>
                <label>Stitch count <input name="stitchCount" type="number" min={0} defaultValue={j.stitchCount ?? ''} /></label>
                <div><button className="adm-btn">{status === 'proof_sent' ? 'Send a new proof' : 'Send proof to customer'}</button></div>
              </form>
            )}
          </section>
        </div>

        <aside style={{ display: 'grid', gap: 20 }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Production</h2>
            <p style={{ margin: '0 0 4px' }}>Due: {fmtDay(j.dueOn)}</p>
            <p style={{ margin: '0 0 4px' }}>Scheduled: {fmtDay(j.scheduledOn)}</p>
            <p style={{ margin: '0 0 4px' }}>Machine: {j.machine ?? '—'} · Operator: {operator ?? '—'}</p>
            {seesCost ? (
              <>
                <p style={{ margin: '0 0 4px' }}>Cost: <b>{money(jobCost(j, rate))}</b></p>
                <p className="adm-sub" style={{ margin: 0 }}>{j.machineMinutes} min at {money(rate)} an hour, plus {money(j.materialsCents)} materials</p>
              </>
            ) : <p style={{ margin: '0 0 4px' }}>Machine time: {j.machineMinutes} min</p>}
            {j.doneAt && <p className="adm-sub">Done {fmtDate(j.doneAt)}</p>}
          </section>

          {canChange && next.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>Move the job</h2>
              <div style={{ display: 'grid', gap: 8 }}>
                {next.map((st) => (
                  <form key={st} action={moveJobAction} className="adm-row">
                    <input type="hidden" name="jobId" value={j.id} />
                    <input type="hidden" name="status" value={st} />
                    {st === 'scheduled' && <input name="scheduledOn" type="date" required defaultValue={j.scheduledOn ?? ''} aria-label="Scheduled for" style={{ width: 170 }} />}
                    <button className={`adm-btn small ${st === 'cancelled' || nextIsBack(status, st) ? 'ghost' : ''}`}>{status === 'quality_check' && st === 'in_production' ? 'Back to production' : MOVE[st] ?? JOB_LABELS[st]}</button>
                  </form>
                ))}
              </div>
              {status === 'proof_sent' && <p className="adm-sub" style={{ marginBottom: 0 }}>The job moves to approved when the customer approves the proof.</p>}
            </section>
          )}

          {canChange && status !== 'done' && status !== 'cancelled' && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>Schedule and cost</h2>
              <form action={saveJobAction} className="adm-form">
                <input type="hidden" name="jobId" value={j.id} />
                <label>Machine <input name="machine" defaultValue={j.machine ?? ''} placeholder="Embroidery 1" /></label>
                <label>Operator
                  <select name="operatorId" defaultValue={j.operatorId ?? ''}>
                    <option value="">Not assigned</option>
                    {people.filter((p) => p.status === 'active' || p.id === j.operatorId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label>Scheduled for <input name="scheduledOn" type="date" defaultValue={j.scheduledOn ?? ''} /></label>
                <label>Due <input name="dueOn" type="date" defaultValue={j.dueOn ?? ''} /></label>
                <label>Machine time <small>Minutes</small><input name="machineMinutes" type="number" min={0} defaultValue={j.machineMinutes} /></label>
                <label>Materials <small>Thread, backing, transfers, in dollars</small><input name="materials" inputMode="decimal" defaultValue={plain(j.materialsCents)} /></label>
                <div><button className="adm-btn">Save</button></div>
              </form>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

/** Moves that send a job back a step get the quieter button. */
function nextIsBack(from: JobStatus, to: JobStatus) {
  return (from === 'proof_sent' && to === 'awaiting_artwork') || (from === 'scheduled' && to === 'approved') || (from === 'quality_check' && to === 'in_production');
}
