import type { Metadata } from 'next';
import { roleName } from '@/lib/permissions/matrix';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { staff } from '@/modules/identity/schema';
import { NotAllowed } from '../NotAllowed';
import { fmtDate, listLocations, staffRoleRows } from '../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Staff') };
}

export default async function StaffList() {
  const s = await requireStaff();
  if (!can(s.actor, 'staff.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [people, assignments, locs] = await Promise.all([
    withOrg((tx) => tx.select().from(staff).orderBy(asc(staff.code)), orgId),
    staffRoleRows(orgId),
    listLocations(orgId),
  ]);
  const tr = await staffTr();
  const locCode = new Map(locs.map((l) => [l.id, l.code]));

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Staff')}</h1>
        <a className="adm-btn" href="/admin/staff/new">{tr('Add staff member')}</a>
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Email')}</th><th>{tr('Roles')}</th><th>{tr('Two-factor')}</th><th>{tr('Last sign-in')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td><a href={`/admin/staff/${p.id}`}>{p.code}</a></td>
                <td><a href={`/admin/staff/${p.id}`}>{p.name}</a></td>
                <td>{p.email}</td>
                <td>
                  {assignments.filter((a) => a.staffId === p.id).map((a) => (
                    <span key={a.id} className="adm-pill" style={{ marginRight: 4 }}>
                      {roleName(a.role, s.staff.language)} · {a.locationId ? locCode.get(a.locationId) : tr('all')}
                    </span>
                  ))}
                </td>
                <td>{p.totpEnabledAt ? <span className="adm-pill ok">{tr('On')}</span> : <span className="adm-pill warn">{tr('Not set up')}</span>}</td>
                <td>{fmtDate(p.lastLoginAt, tr.lang)}</td>
                <td>{p.status === 'active' ? <span className="adm-pill ok">{tr('Active')}</span> : <span className="adm-pill bad">{tr('Deactivated')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
