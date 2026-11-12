import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { TENDER_STATUSES, tenderList } from '@/modules/tenders/service';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { fmtDate } from '../data';
import { money } from '../purchasing/data';
import { daysLeft, isOpen, listIssuers, listStaff, TENDER_LABELS, TENDER_PILL, TYPE_LABELS } from './data';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Tenders') };
}

export default async function TendersPage({ searchParams }: { searchParams: Promise<{ status?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'tender.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [all, people, issuers] = await Promise.all([withOrg((tx) => tenderList(tx), orgId), listStaff(orgId), listIssuers(orgId)]);
  const filter = sp.status ?? 'active';
  const rows = all.filter(({ t }) => filter === 'all' || (filter === 'active' ? !['lost', 'cancelled', 'completed'].includes(t.status) : t.status === filter));
  const names = new Map(people.map((p) => [p.id, p.name]));
  const issuerName = new Map(issuers.map((c) => [c.id, c.name]));
  const now = new Date();

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Tenders')}</h1>
        <div className="adm-row">
          <a className="adm-btn ghost" href="/admin/tenders/library">{tr('Document library')}</a>
          <a className="adm-btn" href="/admin/tenders/new">{tr('New tender')}</a>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={filter} aria-label={tr('Status')}>
          <option value="active">{tr('Still in progress')}</option>
          <option value="all">{tr('All tenders')}</option>
          {TENDER_STATUSES.map((st) => <option key={st} value={st}>{tr.msg(TENDER_LABELS[st])}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Tender')}</th><th>{tr('Issuer')}</th><th>{tr('Sales officer')}</th><th>{tr('Deadline')}</th><th className="adm-num">{tr('Value')}</th><th>{tr('Documents')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ t, docs, ready }) => {
              const days = daysLeft(t.deadline, now);
              const open = isOpen(t.status);
              return (
                <tr key={t.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/tenders/${t.id}`}>{t.number}</a><div className="adm-sub">{tr.msg(TYPE_LABELS[t.type] ?? t.type)}</div></td>
                  <td>{t.title}<div className="adm-sub">{t.reference}</div></td>
                  <td>{t.issuerId ? issuerName.get(t.issuerId) : <span className="adm-muted">—</span>}</td>
                  <td>{names.get(t.salesOfficerId)}{t.backupId && <div className="adm-sub">{tr('Backup: {name}', { name: names.get(t.backupId) ?? '' })}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {fmtDate(t.deadline, tr.lang)}
                    {open && days < 0 && <div><span className="adm-pill bad">{tr('Deadline passed')}</span></div>}
                    {open && days >= 0 && days <= 3 && <div><span className="adm-pill warn">{days === 0 ? tr('Due today') : days === 1 ? tr('{n} day left', { n: 1 }) : tr('{n} days left', { n: days })}</span></div>}
                  </td>
                  <td className="adm-num">{t.valueCents ? money(t.valueCents) : ''}</td>
                  <td>{docs ? <span className={`adm-pill ${ready === docs ? 'ok' : open && days <= 3 ? 'bad' : ''}`}>{tr('{ready} of {total} ready', { ready, total: docs })}</span> : <span className="adm-muted">{tr('None listed')}</span>}</td>
                  <td><span className={`adm-pill ${TENDER_PILL[t.status] ?? ''}`}>{tr.msg(TENDER_LABELS[t.status] ?? t.status)}</span></td>
                </tr>
              );
            })}
            {!rows.length && <EmptyRows cols={8}>{all.length ? tr('No tenders with this status.') : tr('No tenders yet. Add one when an invitation comes in.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
