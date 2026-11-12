import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { addDays, diliDay } from '@/modules/platform/fx';
import { settingNumber } from '@/modules/purchasing/service';
import { saveLibraryDocumentAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { fmtDay, listLibrary } from '../data';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Document library') };
}

export default async function LibraryPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [docs, warnDays] = await Promise.all([listLibrary(orgId), withOrg((tx) => settingNumber(tx, 'document_expiry_warning_days', 30), orgId)]);
  const today = diliDay();
  const soon = addDays(today, warnDays);

  return (
    <>
      <p><a className="adm-back" href="/admin/tenders">{tr('Back')}</a></p>
      <h1>{tr('Document library')}</h1>
      <p className="adm-muted">{tr('Company documents used again and again in tenders: registration, tax clearance, bank letters, certificates. Managers are told {n} days before one expires.', { n: warnDays })}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Document')}</th><th>{tr('File')}</th><th>{tr('Expires')}</th><th /></tr></thead>
          <tbody>
            {docs.map((d) => {
              const f = `lib-${d.id}`;
              const expired = d.expiresOn && d.expiresOn < today;
              const expiring = !expired && d.expiresOn && d.expiresOn <= soon;
              return (
                <tr key={d.id}>
                  <td><input form={f} name="name" required defaultValue={d.name} aria-label={tr('Document name')} style={{ minWidth: 200 }} /><div className="adm-sub">{tr('Added {date}', { date: fmtDate(d.createdAt, tr.lang) })}</div></td>
                  <td><input form={f} name="file" defaultValue={d.file ?? ''} placeholder={tr('Link to the file')} aria-label={tr('File link')} style={{ minWidth: 200 }} />{d.file && <div className="adm-sub"><a href={d.file}>{tr('Open file')}</a></div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <input form={f} name="expiresOn" type="date" defaultValue={d.expiresOn ?? ''} aria-label={tr('Expires on')} style={{ width: 170 }} />
                    {expired && <div><span className="adm-pill bad">{tr('Expired {date}', { date: fmtDay(d.expiresOn, tr.lang) })}</span></div>}
                    {expiring && <div><span className="adm-pill warn">{tr('Expires soon')}</span></div>}
                    {!d.expiresOn && <div className="adm-sub">{tr('Doesn’t expire')}</div>}
                  </td>
                  <td><form id={f} action={saveLibraryDocumentAction}><input type="hidden" name="id" value={d.id} /><button className="adm-btn small ghost">{tr('Save')}</button></form></td>
                </tr>
              );
            })}
            {!docs.length && <EmptyRows cols={4}>{tr('No documents yet. Add the ones most tenders ask for.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Add a document')}</h2>
        <form action={saveLibraryDocumentAction} className="adm-filters" style={{ marginBottom: 0 }}>
          <label className="grow">{tr('Name')} <input name="name" required placeholder={tr('Business registration certificate')} /></label>
          <label className="grow">{tr('File')} <input name="file" placeholder={tr('Link to the file')} /></label>
          <label>{tr('Expires on')} <input name="expiresOn" type="date" /></label>
          <button className="adm-btn">{tr('Add document')}</button>
        </form>
      </section>
    </>
  );
}
