import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { createTenderAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDay, listIssuers, listLibrary, listStaff } from '../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('New tender') };
}

export default async function NewTenderPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [people, issuers, library] = await Promise.all([listStaff(orgId), listIssuers(orgId), listLibrary(orgId)]);
  const active = people.filter((p) => p.status === 'active');
  const today = diliDay();

  return (
    <>
      <p><a className="adm-back" href="/staff/tenders">{tr('Back')}</a></p>
      <h1>{tr('New tender')}</h1>
      <Flash {...await searchParams} />
      <form action={createTenderAction} className="adm-form">
        <label>{tr('Title')} <input name="title" required maxLength={300} /></label>
        <label>{tr('Issuer’s reference')} <input name="reference" required maxLength={100} /></label>
        <label>{tr('Type')}
          <select name="type" defaultValue="tender"><option value="tender">{tr('Tender')}</option><option value="rfq">{tr('Request for quote')}</option><option value="project">{tr('Project')}</option></select>
        </label>
        <label>{tr('Issuer')} <small>{tr('The business account that issued it, if it has one.')}</small>
          <select name="issuerId" defaultValue=""><option value="">{tr('No account')}</option>{issuers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.code}</option>)}</select>
        </label>
        <label>{tr('Sales officer')}
          <select name="salesOfficerId" required defaultValue={s.staff.id}>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label>{tr('Backup')} <small>{tr('Covers when the sales officer is away. Both get the deadline reminders.')}</small>
          <select name="backupId" defaultValue=""><option value="">{tr('No backup')}</option>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label>{tr('Submission deadline')} <small>{tr('Dili time')}</small><input name="deadline" type="datetime-local" required /></label>
        <label>{tr('Estimated value')} <small>{tr('In dollars')}</small><input name="value" inputMode="decimal" /></label>
        <label>{tr('Bid security')} <small>{tr('In dollars, if one is asked for')}</small><input name="bidSecurity" inputMode="decimal" /></label>
        <label>{tr('Required documents')} <small>{tr('One per line. The tender can’t be marked as submitted until each is ready.')}</small><textarea name="required" rows={4} /></label>
        <label>{tr('Optional documents')} <small>{tr('One per line.')}</small><textarea name="optional" rows={2} /></label>
        {library.length > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>{tr('From the document library')}</legend>
            {library.map((d) => {
              const expired = d.expiresOn && d.expiresOn < today;
              return (
                <label key={d.id} className="adm-check">
                  <input type="checkbox" name="libraryDocumentId" value={d.id} disabled={!!expired} />
                  <input type="hidden" name={`libraryName_${d.id}`} value={d.name} />
                  {d.name}{d.expiresOn && <small>{expired ? tr('expired {date}', { date: fmtDay(d.expiresOn, tr.lang) }) : tr('expires {date}', { date: fmtDay(d.expiresOn, tr.lang) })}</small>}
                </label>
              );
            })}
          </fieldset>
        )}
        <div><button className="adm-btn">{tr('Add tender')}</button></div>
      </form>
    </>
  );
}
