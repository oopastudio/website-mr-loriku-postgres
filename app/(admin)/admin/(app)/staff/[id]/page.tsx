import type { Metadata } from 'next';
import { roleName } from '@/lib/permissions/matrix';
import { notFound } from 'next/navigation';
import { desc, eq, or, and } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { auditEvents } from '@/lib/audit/schema';
import { can, decide } from '@/lib/permissions';
import { ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { staff } from '@/modules/identity/schema';
import { assignRoleAction, deactivateStaffAction, removeRoleAction, resetCredentialsAction } from '../../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, listLocations, staffRoleRows } from '../../data';
import { RoleFields } from '../RoleFields';

export const metadata: Metadata = { title: 'Staff member' };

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

  return (
    <>
      <p><a href="/admin/staff">← Staff</a></p>
      <div className="adm-between">
        <h1>{p.name} <span className="adm-muted" style={{ fontWeight: 400 }}>{p.code}</span></h1>
        {active ? <span className="adm-pill ok">Active</span> : <span className="adm-pill bad">Deactivated {fmtDate(p.deactivatedAt)}</span>}
      </div>
      <Flash {...await searchParams} />
      {!canEdit && <p className="adm-msg info">This person holds a role you can’t manage, so you can view but not change them.</p>}

      <div className="adm-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>Details</h2>
          <p>{p.email}<br />Language: {p.language === 'en' ? 'English' : 'Tetun'}<br />
            Two-factor: {p.totpEnabledAt ? `on since ${fmtDate(p.totpEnabledAt)}` : 'not set up yet'}<br />
            Till PIN: {p.pinHash ? 'set' : 'not set'}<br />Last sign-in: {fmtDate(p.lastLoginAt)}</p>
        </div>

        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>Roles</h2>
          <table className="adm-table">
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td>{roleName(a.role, s.staff.language)}</td>
                  <td>{a.locationId ? locCode.get(a.locationId) : 'All locations'}</td>
                  <td style={{ textAlign: 'right' }}>
                    {canEdit && active && (
                      <form action={removeRoleAction} className="adm-inline">
                        <input type="hidden" name="staffId" value={p.id} />
                        <input type="hidden" name="staffRoleId" value={a.id} />
                        <button className="adm-btn ghost small">Remove</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
              {!assignments.length && <tr><td className="adm-muted">No roles: they can sign in but see nothing.</td></tr>}
            </tbody>
          </table>
          {canEdit && active && (
            <form className="adm-form" action={assignRoleAction} style={{ marginTop: 14 }}>
              <input type="hidden" name="staffId" value={p.id} />
              <RoleFields roles={manageable} locations={locations} language={s.staff.language} />
              <div><button className="adm-btn ghost">Add role</button></div>
            </form>
          )}
        </div>

        {canEdit && active && (
          <div className="adm-card">
            <h2 style={{ marginTop: 0 }}>Sign-in</h2>
            <form className="adm-form" action={resetCredentialsAction}>
              <input type="hidden" name="staffId" value={p.id} />
              <label>New temporary password <small>Leave blank to keep. Ends their sessions.</small><input name="password" type="password" minLength={10} autoComplete="new-password" /></label>
              <label>New till PIN <small>Leave blank to keep.</small><input name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" /></label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 400 }}><input type="checkbox" name="resetTwoFactor" style={{ width: 'auto' }} /> Make them set up two-factor again (lost phone)</label>
              <div><button className="adm-btn ghost">Update</button></div>
            </form>
            {p.id !== s.staff.id && (
              <form action={deactivateStaffAction} style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <input type="hidden" name="staffId" value={p.id} />
                <p className="adm-muted" style={{ marginTop: 0 }}>Offboarding ends all their sessions and clears their PIN and two-factor. Their history stays.</p>
                <button className="adm-btn danger">Deactivate {p.name}</button>
              </form>
            )}
          </div>
        )}
      </div>

      {history.length > 0 && (
        <>
          <h2>Recent activity</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>When</th><th>Action</th><th>By</th><th>Detail</th></tr></thead>
              <tbody>
                {history.map((e) => (
                  <tr key={e.id}>
                    <td>{fmtDate(e.createdAt)}</td>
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
