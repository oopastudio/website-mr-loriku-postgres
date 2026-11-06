import type { Metadata } from 'next';
import { roleName } from '@/lib/permissions/matrix';
import { notFound } from 'next/navigation';
import { desc, eq, or, and } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { auditEvents } from '@/lib/audit/schema';
import { can, decide } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { staff } from '@/modules/identity/schema';
import { assignRoleAction, deactivateStaffAction, removeRoleAction, resetCredentialsAction } from '../../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, listLocations, staffRoleRows } from '../../data';
import { RoleFields } from '../RoleFields';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Staff member') };
}

export default async function StaffDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  const d = decide(s.actor, 'staff.manage');
  if (d.outcome === 'deny') return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const orgId = s.actor.organisationId;
  const [[p], assignments, locations, history] = await Promise.all([
    withOrg((tx) => tx.select().from(staff).where(eq(staff.id, id)), orgId),
    staffRoleRows(orgId, id),
    listLocations(orgId),
    can(s.actor, 'audit.view')
      ? withOrg((tx) => tx.select().from(auditEvents).where(or(eq(auditEvents.actorStaffId, id), and(eq(auditEvents.entityType, 'staff'), eq(auditEvents.entityId, String(id))))).orderBy(desc(auditEvents.id)).limit(15), orgId)
      : Promise.resolve([]),
  ]);
  if (!p) notFound();
  const manageable = d.outcome === 'limited' ? ((d.rule.roles as RoleKey[]) ?? []) : ROLES;
  const canEdit = assignments.every((a) => manageable.includes(a.role as RoleKey));
  const locCode = new Map(locations.map((l) => [l.id, l.code]));
  const active = p.status === 'active';
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/admin/staff">{tr('Back')}</a></p>
      <div className="adm-between">
        <h1>{p.name} <span className="adm-muted" style={{ fontWeight: 400 }}>{p.code}</span></h1>
        {active ? <span className="adm-pill ok">{tr('Active')}</span> : <span className="adm-pill bad">{tr('Deactivated {date}', { date: fmtDate(p.deactivatedAt, tr.lang) })}</span>}
      </div>
      <Flash {...await searchParams} />
      {!canEdit && <p className="adm-msg info">{tr('This person holds a role you can’t manage, so you can view but not change them.')}</p>}

      <div className="adm-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
          <p>{p.email}<br />{tr('Language:')} {p.language === 'en' ? 'English' : 'Tetun'}<br />
            {tr('Two-factor:')} {p.totpEnabledAt ? tr('on since {date}', { date: fmtDate(p.totpEnabledAt, tr.lang) }) : tr('not set up yet')}<br />
            {tr('Till PIN:')} {p.pinHash ? tr('set') : tr('not set')}<br />{tr('Last sign-in:')} {fmtDate(p.lastLoginAt, tr.lang)}</p>
        </div>

        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Roles')}</h2>
          <table className="adm-table">
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td>{roleName(a.role, s.staff.language)}</td>
                  <td>{a.locationId ? locCode.get(a.locationId) : tr('All locations')}</td>
                  <td style={{ textAlign: 'right' }}>
                    {canEdit && active && (
                      <form action={removeRoleAction} className="adm-inline">
                        <input type="hidden" name="staffId" value={p.id} />
                        <input type="hidden" name="staffRoleId" value={a.id} />
                        <button className="adm-btn ghost small">{tr('Remove')}</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {!assignments.length && <tr><td className="adm-muted">{tr('No roles: they can sign in but see nothing.')}</td></tr>}
            </tbody>
          </table>
          {canEdit && active && (
            <form className="adm-form" action={assignRoleAction} style={{ marginTop: 14 }}>
              <input type="hidden" name="staffId" value={p.id} />
              <RoleFields roles={manageable} locations={locations} language={s.staff.language} tr={tr} />
              <div><button className="adm-btn ghost">{tr('Add role')}</button></div>
            </form>
          )}
        </div>

        {canEdit && active && (
          <div className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Sign-in')}</h2>
            <form className="adm-form" action={resetCredentialsAction}>
              <input type="hidden" name="staffId" value={p.id} />
              <label>{tr('New temporary password')} <small>{tr('Leave blank to keep. Ends their sessions.')}</small><input name="password" type="password" minLength={10} autoComplete="new-password" /></label>
              <label>{tr('New till PIN')} <small>{tr('Leave blank to keep.')}</small><input name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" /></label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}><input type="checkbox" name="resetTwoFactor" style={{ width: 'auto' }} /> {tr('Make them set up two-factor again (lost phone)')}</label>
              <div><button className="adm-btn ghost">{tr('Update')}</button></div>
            </form>
            {p.id !== s.staff.id && (
              <form action={deactivateStaffAction} style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <input type="hidden" name="staffId" value={p.id} />
                <p className="adm-muted" style={{ marginTop: 0 }}>{tr('Offboarding ends all their sessions and clears their PIN and two-factor. Their history stays.')}</p>
                <button className="adm-btn danger">{tr('Deactivate {name}', { name: p.name })}</button>
              </form>
            )}
          </div>
        )}
      </div>

      {history.length > 0 && (
        <>
          <h2>{tr('Recent activity')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('When')}</th><th>{tr('Action')}</th><th>{tr('By')}</th><th>{tr('Detail')}</th></tr></thead>
              <tbody>
                {history.map((e) => (
                  <tr key={e.id}>
                    <td>{fmtDate(e.createdAt, tr.lang)}</td>
                    <td><code>{e.action}</code></td>
                    <td>{e.actorStaffId ?? '—'}</td>
                    <td><code>{e.after ? JSON.stringify(e.after) : e.before ? JSON.stringify(e.before) : ''}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
