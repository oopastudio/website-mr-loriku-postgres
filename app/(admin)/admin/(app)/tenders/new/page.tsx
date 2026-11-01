import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { createTenderAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDay, listIssuers, listLibrary, listStaff } from '../data';

export const metadata: Metadata = { title: 'New tender' };

export default async function NewTenderPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [people, issuers, library] = await Promise.all([listStaff(orgId), listIssuers(orgId), listLibrary(orgId)]);
  const active = people.filter((p) => p.status === 'active');
  const today = diliDay();

  return (
    <>
      <p><a href="/admin/tenders">← Tenders</a></p>
      <h1>New tender</h1>
      <Flash {...await searchParams} />
      <form action={createTenderAction} className="adm-form">
        <label>Title <input name="title" required maxLength={300} /></label>
        <label>Issuer’s reference <input name="reference" required maxLength={100} /></label>
        <label>Type
          <select name="type" defaultValue="tender"><option value="tender">Tender</option><option value="rfq">Request for quote</option><option value="project">Project</option></select>
        </label>
        <label>Issuer <small>The business account that issued it, if it has one.</small>
          <select name="issuerId" defaultValue=""><option value="">No account</option>{issuers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.code}</option>)}</select>
        </label>
        <label>Sales officer
          <select name="salesOfficerId" required defaultValue={s.staff.id}>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label>Backup <small>Covers when the sales officer is away. Both get the deadline reminders.</small>
          <select name="backupId" defaultValue=""><option value="">No backup</option>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label>Submission deadline <small>Dili time</small><input name="deadline" type="datetime-local" required /></label>
        <label>Estimated value <small>In dollars</small><input name="value" inputMode="decimal" /></label>
        <label>Bid security <small>In dollars, if one is asked for</small><input name="bidSecurity" inputMode="decimal" /></label>
        <label>Required documents <small>One per line. The tender can’t be marked as submitted until each is ready.</small><textarea name="required" rows={4} /></label>
        <label>Optional documents <small>One per line.</small><textarea name="optional" rows={2} /></label>
        {library.length > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>From the document library</legend>
            {library.map((d) => {
              const expired = d.expiresOn && d.expiresOn < today;
              return (
                <label key={d.id} className="adm-check">
                  <input type="checkbox" name="libraryDocumentId" value={d.id} disabled={!!expired} />
                  <input type="hidden" name={`libraryName_${d.id}`} value={d.name} />
                  {d.name}{d.expiresOn && <small>{expired ? `expired ${fmtDay(d.expiresOn)}` : `expires ${fmtDay(d.expiresOn)}`}</small>}
                </label>
              );
            })}
          </fieldset>
        )}
        <div><button className="adm-btn">Add tender</button></div>
      </form>
    </>
  );
}
