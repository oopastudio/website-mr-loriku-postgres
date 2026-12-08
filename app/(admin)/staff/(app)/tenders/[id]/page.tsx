import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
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
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Tender') };
}
const MOVE: Record<string, string> = { preparing: 'Start preparing', submitted: 'Mark as submitted', won: 'Mark as won', lost: 'Mark as lost', cancelled: 'Cancel tender', delivering: 'Start delivering', completed: 'Mark as completed' };

export default async function TenderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const tr = await staffTr();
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
      <p><a className="adm-back" href="/staff/tenders">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{t.number}: {t.title}</h1>
          <div className="adm-sub">{tr.msg(TYPE_LABELS[t.type] ?? t.type)} · {tr('issuer’s reference {ref}', { ref: t.reference })}{issuer && ` · ${issuer.name}`}</div>
        </div>
        <div className="adm-row">
          {open && days < 0 && <span className="adm-pill bad">{tr('Deadline passed')}</span>}
          {open && days >= 0 && days <= 3 && <span className="adm-pill warn">{days === 0 ? tr('Due today') : days === 1 ? tr('{n} day left', { n: 1 }) : tr('{n} days left', { n: days })}</span>}
          <span className={`adm-pill ${TENDER_PILL[t.status] ?? ''}`}>{tr.msg(TENDER_LABELS[t.status] ?? t.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {t.resultNotes && <p className="adm-msg info">{tr('Result: {note}', { note: t.resultNotes })}</p>}

      <div className="adm-two">
        <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <section>
            <h2 style={{ marginTop: 0 }}>{tr('Documents')}</h2>
            {open && missing.length > 0 && <p className="adm-msg info">{missing.length === 1 ? tr('{n} required document not ready yet: {names}.', { n: 1, names: missing.map((d) => d.name).join(', ') }) : tr('{n} required documents not ready yet: {names}.', { n: missing.length, names: missing.map((d) => d.name).join(', ') })}</p>}
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Document')}</th><th>{tr('Status')}</th><th>{tr('Responsible')}</th><th>{tr('File or library document')}</th><th /></tr></thead>
                <tbody>
                  {docs.map((d) => {
                    const f = `doc-${d.id}`;
                    const linked = d.libraryDocumentId ? lib.get(d.libraryDocumentId) : undefined;
                    const locked = d.status === 'submitted';
                    return (
                      <tr key={d.id}>
                        <td>
                          <input form={f} name="name" defaultValue={d.name} aria-label={tr('Document name')} disabled={locked} style={{ minWidth: 160 }} />
                          <label className="adm-check"><input form={f} type="checkbox" name="required" defaultChecked={d.required} disabled={locked} /> {tr('Required')}</label>
                        </td>
                        <td>
                          {locked ? <span className={`adm-pill ${DOC_PILL[d.status]}`}>{tr.msg(DOC_LABELS[d.status])}</span> : (
                            <select form={f} name="status" defaultValue={d.status} aria-label={tr('Status')}>
                              {(['missing', 'in_progress', 'ready'] as const).map((st) => <option key={st} value={st}>{tr.msg(DOC_LABELS[st])}</option>)}
                            </select>
                          )}
                          {d.submittedAt && <div className="adm-sub">{fmtDate(d.submittedAt, tr.lang)}</div>}
                        </td>
                        <td>
                          <select form={f} name="responsibleId" defaultValue={d.responsibleId ?? ''} aria-label={tr('Responsible')} disabled={locked}>
                            <option value="">{tr('No one')}</option>
                            {people.filter((p) => p.status === 'active' || p.id === d.responsibleId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                          </select>
                        </td>
                        <td>
                          <select form={f} name="libraryDocumentId" defaultValue={d.libraryDocumentId ?? ''} aria-label={tr('Library document')} disabled={locked}>
                            <option value="">{tr('Not from the library')}</option>
                            {library.map((x) => <option key={x.id} value={x.id}>{x.name}{x.expiresOn ? ` · ${x.expiresOn < today ? tr('expired {date}', { date: fmtDay(x.expiresOn, tr.lang) }) : tr('expires {date}', { date: fmtDay(x.expiresOn, tr.lang) })}` : ''}</option>)}
                          </select>
                          {linked?.expiresOn && linked.expiresOn < today && <div><span className="adm-pill bad">{tr('Library copy expired {date}', { date: fmtDay(linked.expiresOn, tr.lang) })}</span></div>}
                          <input form={f} name="file" defaultValue={d.file ?? ''} placeholder={tr('Link to the file')} aria-label={tr('File link')} disabled={locked} style={{ marginTop: 4 }} />
                          {d.file && <div className="adm-sub"><a href={d.file}>{tr('Open file')}</a></div>}
                          {linked?.file && <div className="adm-sub"><a href={linked.file}>{tr('Open library copy')}</a></div>}
                        </td>
                        <td>
                          {!locked && (
                            <form id={f} action={setTenderDocumentAction}>
                              <input type="hidden" name="tenderId" value={t.id} /><input type="hidden" name="id" value={d.id} />
                              <button className="adm-btn small ghost">{tr('Save')}</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!docs.length && <EmptyRows cols={5}>{tr('No documents listed yet.')}</EmptyRows>}
                </tbody>
              </table>
            </div>
            {open && (
              <form action={setTenderDocumentAction} className="adm-filters" style={{ marginTop: 12 }}>
                <input type="hidden" name="tenderId" value={t.id} />
                <label className="grow">{tr('Add a document')} <input name="name" required placeholder={tr('Tax clearance certificate')} /></label>
                <label>{tr('From the library')}
                  <select name="libraryDocumentId" defaultValue=""><option value="">{tr('Not from the library')}</option>{library.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                </label>
                <label>{tr('Responsible')}
                  <select name="responsibleId" defaultValue=""><option value="">{tr('No one')}</option>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                </label>
                <label className="adm-check"><input type="checkbox" name="required" defaultChecked /> {tr('Required')}</label>
                <button className="adm-btn ghost">{tr('Add document')}</button>
              </form>
            )}
          </section>

          <section>
            <h2>{tr('Contract milestones')}</h2>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Milestone')}</th><th>{tr('Due')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Done')}</th></tr></thead>
                <tbody>
                  {milestones.map((m) => {
                    const late = !m.doneOn && m.dueOn < today;
                    return (
                      <tr key={m.id}>
                        <td className="adm-wrap">{m.description}<div className="adm-sub">{m.kind === 'invoice' ? tr('Invoice') : tr('Delivery')}</div></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(m.dueOn, tr.lang)}{late && <div><span className="adm-pill bad">{tr('Overdue')}</span></div>}</td>
                        <td className="adm-num">{m.amountCents != null ? money(m.amountCents) : ''}</td>
                        <td>
                          {m.doneOn ? (
                            <><span className="adm-pill ok">{tr('Done {date}', { date: fmtDay(m.doneOn, tr.lang) })}</span>
                              {m.docketId && <div className="adm-sub">{tr('Docket {number}', { number: docNum.get(m.docketId) ?? m.docketId })}</div>}
                              {m.invoiceId && <div className="adm-sub">{tr('Invoice {number}', { number: invNum.get(m.invoiceId) ?? m.invoiceId })}</div>}</>
                          ) : (
                            <form action={completeMilestoneAction} className="adm-row">
                              <input type="hidden" name="tenderId" value={t.id} /><input type="hidden" name="milestoneId" value={m.id} />
                              {m.kind === 'delivery' ? (
                                <select name="docketId" defaultValue="" aria-label={tr('Delivery docket')} style={{ width: 180 }}><option value="">{tr('No docket')}</option>{dockets.map((d) => <option key={d.id} value={d.id}>{d.number} · {statusLabel(tr, d.status)}</option>)}</select>
                              ) : (
                                <select name="invoiceId" defaultValue="" aria-label={tr('Invoice')} style={{ width: 180 }}><option value="">{tr('No invoice')}</option>{invs.map((i) => <option key={i.id} value={i.id}>{i.number} · {money(i.totalCents)}</option>)}</select>
                              )}
                              <button className="adm-btn small">{tr('Mark as done')}</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!milestones.length && <EmptyRows cols={4}>{canMilestones ? tr('No milestones yet. Add the delivery and invoice dates from the contract.') : tr('Milestones can be added once the tender is won.')}</EmptyRows>}
                </tbody>
              </table>
            </div>
            {canMilestones && (
              <form action={addMilestoneAction} className="adm-filters" style={{ marginTop: 12 }}>
                <input type="hidden" name="tenderId" value={t.id} />
                <label>{tr('Kind')} <select name="kind" defaultValue="delivery"><option value="delivery">{tr('Delivery')}</option><option value="invoice">{tr('Invoice')}</option></select></label>
                <label className="grow">{tr('Description')} <input name="description" required placeholder={tr('First delivery: 200 uniforms')} /></label>
                <label>{tr('Due')} <input name="dueOn" type="date" required /></label>
                <label>{tr('Amount')} <input name="amount" inputMode="decimal" placeholder={tr('Optional')} /></label>
                <button className="adm-btn ghost">{tr('Add milestone')}</button>
              </form>
            )}
          </section>

          <section>
            <div className="adm-between" style={{ marginBottom: 8 }}>
              <h2 style={{ margin: 0 }}>{tr('Shipments')}</h2>
              {can(s.actor, 'shipment.manage') && <a className="adm-btn ghost small" href={`/staff/shipments?tender=${t.id}#new`}>{tr('Add a shipment')}</a>}
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Number')}</th><th>{tr('Method')}</th><th>{tr('Expected')}</th><th>{tr('Status')}</th></tr></thead>
                <tbody>
                  {ships.map((x) => {
                    const late = x.eta && x.eta < today && !['received', 'delivered_to_client'].includes(x.status);
                    return (
                      <tr key={x.id}>
                        <td><a href={`/staff/shipments/${x.id}`}>{x.number}</a>{x.reference && <div className="adm-sub">{x.reference}</div>}</td>
                        <td>{x.method}{x.carrier && <div className="adm-sub">{x.carrier}</div>}</td>
                        <td>{fmtDay(x.eta, tr.lang)}{late && <div><span className="adm-pill bad">{tr('Late')}</span></div>}</td>
                        <td><span className="adm-pill">{tr.msg(SHIPMENT_LABELS[x.status as ShipmentStatus] ?? x.status)}</span></td>
                      </tr>
                    );
                  })}
                  {!ships.length && <EmptyRows cols={4}>{tr('No shipments linked to this tender.')}</EmptyRows>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Facts')}</h2>
            <p style={{ margin: '0 0 4px' }}>{tr('Deadline:')} <b>{fmtDate(t.deadline, tr.lang)}</b></p>
            <p style={{ margin: '0 0 4px' }}>{tr('Sales officer:')} {names.get(t.salesOfficerId)}{t.backupId && ` · ${tr('backup {name}', { name: names.get(t.backupId) ?? '' })}`}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Value:')} {t.valueCents ? money(t.valueCents) : '—'}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Bid security:')} {t.bidSecurityCents != null ? money(t.bidSecurityCents) : '—'}{t.bidSecurityReturnedOn && ` · ${tr('returned {date}', { date: fmtDay(t.bidSecurityReturnedOn, tr.lang) })}`}</p>
            <p style={{ margin: '0 0 4px' }}>{tr('Performance guarantee expires:')} {fmtDay(t.guaranteeExpiresOn, tr.lang)}</p>
            <p className="adm-sub" style={{ margin: 0 }}>{tr('Added {date}', { date: fmtDate(t.createdAt, tr.lang) })}</p>
          </section>

          {next.length > 0 && (
            <section className="adm-card">
              <h2 style={{ marginTop: 0 }}>{tr('Change status')}</h2>
              <form action={tenderStatusAction} className="adm-form">
                <input type="hidden" name="tenderId" value={t.id} />
                <label>{tr('New status')}
                  <select name="status">{next.map((st) => <option key={st} value={st}>{tr.msg(MOVE[st] ?? TENDER_LABELS[st])}</option>)}</select>
                </label>
                {(next.includes('won') || next.includes('lost')) && <label>{tr('Result note')} <small>{tr('Needed when it is won or lost: price, who won, what to learn.')}</small><textarea name="resultNotes" rows={3} defaultValue={t.resultNotes ?? ''} /></label>}
                {next.includes('submitted') && <p className="adm-sub" style={{ margin: 0 }}>{tr('Every required document must be ready before it can be marked as submitted.')}</p>}
                <div><button className="adm-btn">{tr('Change status')}</button></div>
              </form>
            </section>
          )}

          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Edit details')}</h2>
            <form action={updateTenderAction} className="adm-form">
              <input type="hidden" name="tenderId" value={t.id} />
              <label>{tr('Sales officer')}
                <select name="salesOfficerId" defaultValue={t.salesOfficerId}>{people.filter((p) => p.status === 'active' || p.id === t.salesOfficerId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </label>
              <label>{tr('Backup')}
                <select name="backupId" defaultValue={t.backupId ?? ''}><option value="">{tr('No backup')}</option>{people.filter((p) => p.status === 'active' || p.id === t.backupId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </label>
              <label>{tr('Submission deadline')} <small>{tr('Dili time')}</small><input name="deadline" type="datetime-local" required defaultValue={diliInput(t.deadline)} /></label>
              <label>{tr('Estimated value')} <input name="value" inputMode="decimal" defaultValue={plain(t.valueCents)} /></label>
              <label>{tr('Bid security')} <input name="bidSecurity" inputMode="decimal" defaultValue={plain(t.bidSecurityCents)} /></label>
              <label>{tr('Bid security returned on')} <input name="bidSecurityReturnedOn" type="date" defaultValue={t.bidSecurityReturnedOn ?? ''} /></label>
              <label>{tr('Performance guarantee expires')} <input name="guaranteeExpiresOn" type="date" defaultValue={t.guaranteeExpiresOn ?? ''} /></label>
              <div><button className="adm-btn ghost">{tr('Save details')}</button></div>
            </form>
          </section>
        </aside>
      </div>
    </>
  );
}
