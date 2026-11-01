import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies, invoices } from '@/modules/customers/schema';
import { deliveryDockets } from '@/modules/orders/schema';
import { diliDay } from '@/modules/platform/fx';
import { SHIPMENT_LABELS, tenderNext, type ShipmentStatus } from '@/modules/tenders/service';
import { contractMilestones, shipments, tenderDocuments, tenders } from '@/modules/tenders/schema';
import { addMilestoneAction, completeMilestoneAction, setTenderDocumentAction, tenderStatusAction, updateTenderAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { money, plain } from '../../purchasing/data';
import { daysLeft, diliInput, DOC_LABELS, DOC_PILL, fmtDay, isOpen, listLibrary, listStaff, TENDER_LABELS, TENDER_PILL, TYPE_LABELS } from '../data';

export const metadata: Metadata = { title: 'Tender' };
const MOVE: Record<string, string> = { preparing: 'Start preparing', submitted: 'Mark as submitted', won: 'Mark as won', lost: 'Mark as lost', cancelled: 'Cancel tender', delivering: 'Start delivering', completed: 'Mark as completed' };

export default async function TenderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [data, people, library] = await Promise.all([
    withOrg(async (tx) => {
      const [t] = await tx.select().from(tenders).where(eq(tenders.id, id));
      if (!t) return null;
      const [issuer] = t.issuerId ? await tx.select({ name: companies.name, code: companies.code }).from(companies).where(eq(companies.id, t.issuerId)) : [];
      return {
        t,
        issuer,
        docs: await tx.select().from(tenderDocuments).where(eq(tenderDocuments.tenderId, id)).orderBy(asc(tenderDocuments.position)),
        milestones: await tx.select().from(contractMilestones).where(eq(contractMilestones.tenderId, id)).orderBy(asc(contractMilestones.dueOn), asc(contractMilestones.id)),
        ships: await tx.select().from(shipments).where(eq(shipments.tenderId, id)).orderBy(desc(shipments.id)),
        dockets: await tx.select({ id: deliveryDockets.id, number: deliveryDockets.number, status: deliveryDockets.status }).from(deliveryDockets).where(eq(deliveryDockets.tenderId, id)).orderBy(desc(deliveryDockets.id)),
        invs: t.issuerId ? await tx.select({ id: invoices.id, number: invoices.number, totalCents: invoices.totalCents, status: invoices.status }).from(invoices).where(eq(invoices.companyId, t.issuerId)).orderBy(desc(invoices.id)).limit(50) : [],
      };
    }, orgId),
    listStaff(orgId),
    listLibrary(orgId),
  ]);
  if (!data) notFound();
  const { t, issuer, docs, milestones, ships, dockets, invs } = data;
  const names = new Map(people.map((p) => [p.id, p.name]));
  const active = people.filter((p) => p.status === 'active');
  const lib = new Map(library.map((d) => [d.id, d]));
  const next = tenderNext(t.status);
  const today = diliDay();
  const days = daysLeft(t.deadline);
  const open = isOpen(t.status);
  const missing = docs.filter((d) => d.required && !['ready', 'submitted'].includes(d.status));
  const canMilestones = t.status === 'won' || t.status === 'delivering';
  const docNum = new Map(dockets.map((d) => [d.id, d.number]));
  const invNum = new Map(invs.map((i) => [i.id, i.number]));

  return (
    <>
      <p><a href="/admin/tenders">← Tenders</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{t.number}: {t.title}</h1>
          <div className="adm-sub">{TYPE_LABELS[t.type] ?? t.type} · issuer’s reference {t.reference}{issuer && ` · ${issuer.name}`}</div>
        </div>
        <div className="adm-row">
          {open && days < 0 && <span className="adm-pill bad">Deadline passed</span>}
          {open && days >= 0 && days <= 3 && <span className="adm-pill warn">{days === 0 ? 'Due today' : `${days} day${days === 1 ? '' : 's'} left`}</span>}
          <span className={`adm-pill ${TENDER_PILL[t.status] ?? ''}`}>{TENDER_LABELS[t.status] ?? t.status}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {t.resultNotes && <p className="adm-msg info">Result: {t.resultNotes}</p>}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 20 }}>
          <section>
            <h2 style={{ marginTop: 0 }}>Documents</h2>
            {open && missing.length > 0 && <p className="adm-msg info">{missing.length} required document{missing.length === 1 ? '' : 's'} not ready yet: {missing.map((d) => d.name).join(', ')}.</p>}
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>Document</th><th>Status</th><th>Responsible</th><th>File or library document</th><th /></tr></thead>
                <tbody>
                  {docs.map((d) => {
                    const f = `doc-${d.id}`;
                    const linked = d.libraryDocumentId ? lib.get(d.libraryDocumentId) : undefined;
                    const locked = d.status === 'submitted';
                    return (
                      <tr key={d.id}>
                        <td>
                          <input form={f} name="name" defaultValue={d.name} aria-label="Document name" disabled={locked} style={{ minWidth: 160 }} />
                          <label className="adm-check"><input form={f} type="checkbox" name="required" defaultChecked={d.required} disabled={locked} /> Required</label>
                        </td>
                        <td>
                          {locked ? <span className={`adm-pill ${DOC_PILL[d.status]}`}>{DOC_LABELS[d.status]}</span> : (
                            <select form={f} name="status" defaultValue={d.status} aria-label="Status">
                              {(['missing', 'in_progress', 'ready'] as const).map((st) => <option key={st} value={st}>{DOC_LABELS[st]}</option>)}
                            </select>
                          )}
                          {d.submittedAt && <div className="adm-sub">{fmtDate(d.submittedAt)}</div>}
                        </td>
                        <td>
                          <select form={f} name="responsibleId" defaultValue={d.responsibleId ?? ''} aria-label="Responsible" disabled={locked}>
                            <option value="">No one</option>
                            {people.filter((p) => p.status === 'active' || p.id === d.responsibleId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </td>
                        <td>
                          <select form={f} name="libraryDocumentId" defaultValue={d.libraryDocumentId ?? ''} aria-label="Library document" disabled={locked}>
                            <option value="">Not from the library</option>
                            {library.map((x) => <option key={x.id} value={x.id}>{x.name}{x.expiresOn ? ` · ${x.expiresOn < today ? 'expired' : 'expires'} ${fmtDay(x.expiresOn)}` : ''}</option>)}
                          </select>
                          {linked?.expiresOn && linked.expiresOn < today && <div><span className="adm-pill bad">Library copy expired {fmtDay(linked.expiresOn)}</span></div>}
                          <input form={f} name="file" defaultValue={d.file ?? ''} placeholder="Link to the file" aria-label="File link" disabled={locked} style={{ marginTop: 4 }} />
                          {d.file && <div className="adm-sub"><a href={d.file}>Open file</a></div>}
                          {linked?.file && <div className="adm-sub"><a href={linked.file}>Open library copy</a></div>}
                        </td>
                        <td>
                          {!locked && (
                            <form id={f} action={setTenderDocumentAction}>
                              <input type="hidden" name="tenderId" value={t.id} /><input type="hidden" name="id" value={d.id} />
                              <button className="adm-btn small ghost">Save</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!docs.length && <tr><td colSpan={5} className="adm-muted">No documents listed yet.</td></tr>}
                </tbody>
              </table>
            </div>
            {open && (
              <form action={setTenderDocumentAction} className="adm-filters" style={{ marginTop: 12 }}>
                <input type="hidden" name="tenderId" value={t.id} />
                <label className="grow">Add a document <input name="name" required placeholder="Tax clearance certificate" /></label>
                <label>From the library
                  <select name="libraryDocumentId" defaultValue=""><option value="">Not from the library</option>{library.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                </label>
                <label>Responsible
                  <select name="responsibleId" defaultValue=""><option value="">No one</option>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                </label>
                <label className="adm-check"><input type="checkbox" name="required" defaultChecked /> Required</label>
                <button className="adm-btn ghost">Add document</button>
              </form>
            )}
          </section>

          <section>
            <h2>Contract milestones</h2>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>Milestone</th><th>Due</th><th className="adm-num">Amount</th><th>Done</th></tr></thead>
                <tbody>
                  {milestones.map((m) => {
                    const late = !m.doneOn && m.dueOn < today;
                    return (
                      <tr key={m.id}>
                        <td>{m.description}<div className="adm-sub">{m.kind === 'invoice' ? 'Invoice' : 'Delivery'}</div></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(m.dueOn)}{late && <div><span className="adm-pill bad">Overdue</span></div>}</td>
                        <td className="adm-num">{m.amountCents != null ? money(m.amountCents) : ''}</td>
                        <td>
                          {m.doneOn ? (
                            <><span className="adm-pill ok">Done {fmtDay(m.doneOn)}</span>
                              {m.docketId && <div className="adm-sub">Docket {docNum.get(m.docketId) ?? m.docketId}</div>}
                              {m.invoiceId && <div className="adm-sub">Invoice {invNum.get(m.invoiceId) ?? m.invoiceId}</div>}</>
                          ) : (
                            <form action={completeMilestoneAction} className="adm-row">
                              <input type="hidden" name="tenderId" value={t.id} /><input type="hidden" name="milestoneId" value={m.id} />
                              {m.kind === 'delivery' ? (
                                <select name="docketId" defaultValue="" aria-label="Delivery docket" style={{ width: 180 }}><option value="">No docket</option>{dockets.map((d) => <option key={d.id} value={d.id}>{d.number} · {d.status.replace(/_/g, ' ')}</option>)}</select>
                              ) : (
                                <select name="invoiceId" defaultValue="" aria-label="Invoice" style={{ width: 180 }}><option value="">No invoice</option>{invs.map((i) => <option key={i.id} value={i.id}>{i.number} · {money(i.totalCents)}</option>)}</select>
                              )}
                              <button className="adm-btn small">Mark as done</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!milestones.length && <tr><td colSpan={4} className="adm-muted">{canMilestones ? 'No milestones yet. Add the delivery and invoice dates from the contract.' : 'Milestones can be added once the tender is won.'}</td></tr>}
                </tbody>
              </table>
            </div>
            {canMilestones && (
              <form action={addMilestoneAction} className="adm-filters" style={{ marginTop: 12 }}>
                <input type="hidden" name="tenderId" value={t.id} />
                <label>Kind <select name="kind" defaultValue="delivery"><option value="delivery">Delivery</option><option value="invoice">Invoice</option></select></label>
                <label className="grow">Description <input name="description" required placeholder="First delivery: 200 uniforms" /></label>
                <label>Due <input name="dueOn" type="date" required /></label>
                <label>Amount <input name="amount" inputMode="decimal" placeholder="Optional" /></label>
                <button className="adm-btn ghost">Add milestone</button>
              </form>
            )}
          </section>

          <section>
            <div className="adm-between" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>Shipments</h2>
              {can(s.actor, 'shipment.manage') && <a className="adm-btn ghost small" href={`/admin/shipments?tender=${t.id}#new`}>Add a shipment</a>}
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>Number</th><th>Method</th><th>Expected</th><th>Status</th></tr></thead>
                <tbody>
                  {ships.map((x) => {
                    const late = x.eta && x.eta < today && !['received', 'delivered_to_client'].includes(x.status);
                    return (
                      <tr key={x.id}>
                        <td><a href={`/admin/shipments/${x.id}`}>{x.number}</a>{x.reference && <div className="adm-sub">{x.reference}</div>}</td>
                        <td>{x.method}{x.carrier && <div className="adm-sub">{x.carrier}</div>}</td>
                        <td>{fmtDay(x.eta)}{late && <div><span className="adm-pill bad">Late</span></div>}</td>
                        <td><span className="adm-pill">{SHIPMENT_LABELS[x.status as ShipmentStatus] ?? x.status}</span></td>
                      </tr>
                    );
                  })}
                  {!ships.length && <tr><td colSpan={4} className="adm-muted">No shipments linked to this tender.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside style={{ display: 'grid', gap: 20 }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Facts</h2>
            <p style={{ margin: '0 0 4px' }}>Deadline: <b>{fmtDate(t.deadline)}</b></p>
            <p style={{ margin: '0 0 4px' }}>Sales officer: {names.get(t.salesOfficerId)}{t.backupId && ` · backup ${names.get(t.backupId)}`}</p>
            <p style={{ margin: '0 0 4px' }}>Value: {t.valueCents ? money(t.valueCents) : '—'}</p>
            <p style={{ margin: '0 0 4px' }}>Bid security: {t.bidSecurityCents != null ? money(t.bidSecurityCents) : '—'}{t.bidSecurityReturnedOn && ` · returned ${fmtDay(t.bidSecurityReturnedOn)}`}</p>
            <p style={{ margin: '0 0 4px' }}>Performance guarantee expires: {fmtDay(t.guaranteeExpiresOn)}</p>
            <p className="adm-sub" style={{ margin: 0 }}>Added {fmtDate(t.createdAt)}</p>
          </section>

          {next.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>Change status</h2>
              <form action={tenderStatusAction} className="adm-form">
                <input type="hidden" name="tenderId" value={t.id} />
                <label>New status
                  <select name="status">{next.map((st) => <option key={st} value={st}>{MOVE[st] ?? TENDER_LABELS[st]}</option>)}</select>
                </label>
                {(next.includes('won') || next.includes('lost')) && <label>Result note <small>Needed when it is won or lost: price, who won, what to learn.</small><textarea name="resultNotes" rows={3} defaultValue={t.resultNotes ?? ''} /></label>}
                {next.includes('submitted') && <p className="adm-sub" style={{ margin: 0 }}>Every required document must be ready before it can be marked as submitted.</p>}
                <div><button className="adm-btn">Change status</button></div>
              </form>
            </section>
          )}

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Edit details</h2>
            <form action={updateTenderAction} className="adm-form">
              <input type="hidden" name="tenderId" value={t.id} />
              <label>Sales officer
                <select name="salesOfficerId" defaultValue={t.salesOfficerId}>{people.filter((p) => p.status === 'active' || p.id === t.salesOfficerId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </label>
              <label>Backup
                <select name="backupId" defaultValue={t.backupId ?? ''}><option value="">No backup</option>{people.filter((p) => p.status === 'active' || p.id === t.backupId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </label>
              <label>Submission deadline <small>Dili time</small><input name="deadline" type="datetime-local" required defaultValue={diliInput(t.deadline)} /></label>
              <label>Estimated value <input name="value" inputMode="decimal" defaultValue={plain(t.valueCents)} /></label>
              <label>Bid security <input name="bidSecurity" inputMode="decimal" defaultValue={plain(t.bidSecurityCents)} /></label>
              <label>Bid security returned on <input name="bidSecurityReturnedOn" type="date" defaultValue={t.bidSecurityReturnedOn ?? ''} /></label>
              <label>Performance guarantee expires <input name="guaranteeExpiresOn" type="date" defaultValue={t.guaranteeExpiresOn ?? ''} /></label>
              <div><button className="adm-btn ghost">Save details</button></div>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
