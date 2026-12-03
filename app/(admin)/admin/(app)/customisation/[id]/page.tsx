import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { isLink, JOB_LABELS, jobCost, LOGO_ON_FILE, LOGO_TO_FOLLOW, nextStatuses, PROOF_STATUSES, type JobStatus } from '@/modules/orders/jobs';
import { staffWithRoles } from '@/modules/approvals/service';
import { customisationJobs } from '@/modules/orders/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { diliDay } from '@/modules/platform/fx';
import { orderLines, orders } from '@/modules/sales/schema';
import { moveJobAction, saveJobAction, sendProofAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay as fmtShared } from '../../data';
import { staffTr } from '@/lib/i18n/server';
import { money, plain } from '../../purchasing/data';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Customisation job') }; }
const SERVICE: Record<string, string> = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' };
const PILL: Partial<Record<JobStatus, string>> = { awaiting_artwork: 'warn', proof_sent: 'lim', approved: 'ok', scheduled: 'lim', in_production: 'lim', quality_check: 'warn', done: 'ok', cancelled: 'bad' };
const MOVE: Partial<Record<JobStatus, string>> = { awaiting_artwork: 'Back to waiting for artwork', approved: 'Back to approved', scheduled: 'Schedule', in_production: 'Start production', quality_check: 'Send to quality check', done: 'Mark as done', cancelled: 'Cancel job' };
const fmtDay = (d: string | null, lang?: string) => fmtShared(d, lang);

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  const seesCost = decide(s.actor, 'cost.view').outcome === 'allow';
  // Materials are a cost: hidden without cost.view, editable only with cost.edit (29 Nov test, M8)
  const canEditCost = seesCost && decide(s.actor, 'cost.edit').outcome === 'allow';
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ j: customisationJobs, o: orders }).from(customisationJobs).innerJoin(orders, eq(orders.id, customisationJobs.orderId)).where(eq(customisationJobs.id, id));
    if (!row) return null;
    return {
      ...row,
      lines: await tx.select().from(orderLines).where(eq(orderLines.jobId, id)).orderBy(asc(orderLines.position)),
      people: await tx.select({ id: staff.id, name: staff.name, status: staff.status }).from(staff).orderBy(asc(staff.name)),
      // Operators: the roles that run the board (Owner, Manager, Logistics), not every staff member (QA loop 2026-12-03, L1 O-16)
      operators: new Set(await staffWithRoles(tx, ['owner', 'manager', 'logistics'])),
      rate: await settingNumber(tx, 'machine_hourly_rate_cents', 1500),
    };
  }, s.actor.organisationId);
  if (!data) notFound();
  const { j, o, lines, people, rate, operators } = data;
  const status = j.status as JobStatus;
  const canChange = can(s.actor, 'customisation.update_status');
  const next = nextStatuses(j.status);
  const operator = people.find((p) => p.id === j.operatorId)?.name;
  // An approved job can still get a proof until it is scheduled, e.g. when the customer adds a logo (29 Nov test, R2-M10)
  const proofOpen = PROOF_STATUSES.includes(status);
  // The proof link is shown once, straight after sending: only its hash is stored. It comes in a five-minute
  // cookie set by Send, so the token never sits in the address bar (QA loop 2026-12-03, L1 O-31).
  let proofLink: string | null = null;
  const sentProof = (await cookies()).get(`proof_link_${j.id}`)?.value;
  if (sentProof && /^\/proof\/[A-Za-z0-9_-]+$/.test(sentProof)) {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    proofLink = host ? `${h.get('x-forwarded-proto') ?? 'https'}://${host}${sentProof}` : sentProof;
  }
  // The artwork's placeholder lines in the reader's language (QA loop 2026-12-03, L1 O-18)
  const artLine = (l: string) => l.replace(LOGO_TO_FOLLOW, tr('Customer will send the logo')).replace(LOGO_ON_FILE, tr('Logo on file from an earlier order'));
  const late = j.dueOn && j.dueOn < diliDay() && status !== 'done' && status !== 'cancelled';

  return (
    <>
      <p><a className="adm-back" href="/admin/customisation">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{j.number}</h1>
          <div className="adm-sub">{SERVICE[j.service] ? tr.msg(SERVICE[j.service]) : j.service} · {tr('order')} <a href={`/admin/orders/${o.id}`}>{o.number}</a>{(o.customerName || o.customerPhone) && ` · ${o.customerName ?? o.customerPhone}`}</div>
        </div>
        <div className="adm-row">
          {late && <span className="adm-pill bad">{tr('Late')}</span>}
          <span className={`adm-pill ${PILL[status] ?? ''}`}>{JOB_LABELS[status] ? tr.msg(JOB_LABELS[status]) : j.status}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {proofLink && (
        <div className="adm-msg info">
          {tr('Customer link for this proof (shown only now, copy it if you need to send it yourself):')}<br />
          <a href={proofLink} style={{ overflowWrap: 'anywhere' }}>{proofLink}</a>
        </div>
      )}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th>{tr('Names to add')}</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.title}<div className="adm-sub">{l.sku}</div></td>
                    <td className="adm-num">{l.quantity}</td>
                    <td>{l.names?.filter((n) => n.trim()).join(', ') || <span className="adm-muted">{tr('None')}</span>}</td>
                  </tr>
                ))}
                {!lines.length && <EmptyRows cols={3}>{tr('No order lines are linked to this job.')}</EmptyRows>}
              </tbody>
            </table>
          </div>

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Proof')}</h2>
            <p style={{ margin: '0 0 4px' }}>{tr('Artwork:')} {j.artwork ? (
              // One line per logo; a file path is a link
              j.artwork.split('\n').map((l, k) => {
                const m = l.match(/(\/admin\/\S+|https?:\/\/\S+)/);
                return <span key={k} style={{ display: 'block' }}>{m ? <>{artLine(l.slice(0, m.index))}<a href={m[0]}>{m[0]}</a></> : artLine(l)}</span>;
              })
            ) : <span className="adm-muted">{tr('not received')}</span>}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Proof:')} {j.proof ? (isLink(j.proof) ? <a href={j.proof}>{j.proof}</a> : j.proof) : <span className="adm-muted">{tr('not sent')}</span>}</p>
            <p className="adm-sub" style={{ margin: '0 0 12px' }}>{[j.placement && tr('Placement: {text}', { text: j.placement }), j.colours && tr('Colours: {text}', { text: j.colours }), j.stitchCount != null && tr('{n} stitches', { n: j.stitchCount.toLocaleString('en-AU') })].filter(Boolean).join(' · ') || tr('No placement, colours or stitch count yet.')}</p>
            {j.proofDecision ? (
              <p className={`adm-msg ${j.proofDecision === 'approved' ? 'ok' : 'bad'}`} style={{ margin: 0 }}>
                {j.proofDecision === 'approved' ? tr('The customer approved the proof on {when}.', { when: fmtDate(j.proofDecidedAt, tr.lang) }) : tr('The customer asked for changes on {when}.', { when: fmtDate(j.proofDecidedAt, tr.lang) })}
                {j.proofNote && <><br />{tr('Their note: “{note}”', { note: j.proofNote })}</>}
              </p>
            ) : status === 'proof_sent' ? <p className="adm-muted" style={{ margin: 0 }}>{tr('Waiting for the customer to answer.')}</p> : null}

            {/* Only a names-only job starts approved; a logo job approved by the customer gets no such hint (QA loop 2026-12-03, L1 O-17) */}
            {canChange && proofOpen && status === 'approved' && !j.proofDecision && !j.artwork && <p className="adm-sub" style={{ margin: '12px 0 0' }}>{tr('Names-only jobs start approved. If the customer wants a logo or to see a proof first, send one here: the job waits for their answer.')}</p>}
            {canChange && proofOpen && (
              <form action={sendProofAction} className="adm-form" style={{ marginTop: 16 }}>
                <input type="hidden" name="jobId" value={j.id} />
                <label>{tr('Artwork')} <small>{tr('Link to the customer’s logo file.')}</small><textarea name="artwork" rows={Math.max(2, (j.artwork ?? '').split('\n').length)} defaultValue={j.artwork ?? ''} /></label>
                <label>{tr('Proof')} <small>{tr('Link to the mock-up the customer will approve, starting with https:// or /.')}</small><input name="proof" required defaultValue="" pattern="https://\S+|/[^\/\\\s]\S*" placeholder="https://" />{/* https:// or a path on this site, never //host (QA loop 2026-12-03, O2-1) */}</label>
                <label>{tr('Placement')} <input name="placement" maxLength={100} defaultValue={j.placement ?? ''} placeholder={tr('Left chest')} />{/* (QA loop 2026-12-03, W5-4) */}</label>
                <label>{tr('Colours')} <input name="colours" maxLength={200} defaultValue={j.colours ?? ''} /></label>
                <label>{tr('Stitch count')} <input name="stitchCount" type="number" min={0} defaultValue={j.stitchCount ?? ''} /></label>
                <div><button className="adm-btn">{status === 'proof_sent' ? tr('Send a new proof') : tr('Send proof to customer')}</button></div>
              </form>
            )}
          </section>
        </div>

        <aside style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Production')}</h2>
            <p style={{ margin: '0 0 4px' }}>{tr('Due: {date}', { date: fmtDay(j.dueOn, tr.lang) })}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Scheduled: {date}', { date: fmtDay(j.scheduledOn, tr.lang) })}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Machine: {machine}', { machine: j.machine ?? '—' })} · {tr('Operator: {name}', { name: operator ?? '—' })}</p>
            {seesCost ? (
              <>
                <p style={{ margin: '0 0 4px' }}>{tr('Cost:')} <b>{money(jobCost(j, rate))}</b></p>
                <p className="adm-sub" style={{ margin: 0 }}>{tr('{n} min at {rate} an hour, plus {materials} materials', { n: j.machineMinutes, rate: money(rate), materials: money(j.materialsCents) })}</p>
              </>
            ) : <p style={{ margin: '0 0 4px' }}>{tr('Machine time: {n} min', { n: j.machineMinutes })}</p>}
            {j.doneAt && <p className="adm-sub">{tr('Done {when}', { when: fmtDate(j.doneAt, tr.lang) })}</p>}
          </section>

          {canChange && next.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>{tr('Move the job')}</h2>
              <div style={{ display: 'grid', gap: 8 }}>
                {next.map((st) => (
                  <form key={st} action={moveJobAction} className="adm-row">
                    <input type="hidden" name="jobId" value={j.id} />
                    <input type="hidden" name="status" value={st} />
                    {st === 'scheduled' && <input name="scheduledOn" type="date" required min={diliDay()} defaultValue={j.scheduledOn ?? ''} aria-label={tr('Scheduled for')} style={{ width: 170 }} />}
                    <button className={`adm-btn small ${st === 'cancelled' || nextIsBack(status, st) ? 'ghost' : ''}`}>{status === 'quality_check' && st === 'in_production' ? tr('Back to production') : tr.msg(MOVE[st] ?? JOB_LABELS[st])}</button>
                  </form>
                ))}
              </div>
              {status === 'proof_sent' && <p className="adm-sub" style={{ marginBottom: 0 }}>{tr('The job moves to approved when the customer approves the proof.')}</p>}
            </section>
          )}

          {canChange && status !== 'done' && status !== 'cancelled' && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>{canEditCost ? tr('Schedule and cost') : tr('Schedule')}</h2>
              <form action={saveJobAction} className="adm-form">
                <input type="hidden" name="jobId" value={j.id} />
                <label>{tr('Machine')} <input name="machine" defaultValue={j.machine ?? ''} placeholder={tr('Embroidery 1')} /></label>
                <label>{tr('Operator')}
                  <select name="operatorId" defaultValue={j.operatorId ?? ''}>
                    <option value="">{tr('Not assigned')}</option>
                    {people.filter((p) => (p.status === 'active' && operators.has(p.id)) || p.id === j.operatorId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label>{tr('Scheduled for')} <input name="scheduledOn" type="date" min={j.scheduledOn && j.scheduledOn < diliDay() ? j.scheduledOn : diliDay()} defaultValue={j.scheduledOn ?? ''} /></label>
                <label>{tr('Due')} <input name="dueOn" type="date" defaultValue={j.dueOn ?? ''} /></label>
                <label>{tr('Machine time')} <small>{tr('Minutes')}</small><input name="machineMinutes" type="number" min={0} defaultValue={j.machineMinutes} /></label>
                {canEditCost && <label>{tr('Materials')} <small>{tr('Thread, backing, transfers, in dollars')}</small><input name="materials" inputMode="decimal" defaultValue={plain(j.materialsCents)} /></label>}
                <div><button className="adm-btn">{tr('Save')}</button></div>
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
