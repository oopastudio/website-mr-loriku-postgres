import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { ROLE_NAMES, type RoleKey } from '@/lib/permissions/matrix';
import { staff } from '@/modules/identity/schema';
import { NotAllowed } from '../NotAllowed';
import { fmtDate, listLocations, staffRoleRows } from '../data';

export const metadata: Metadata = { title: 'Staff' };

export default async function StaffList() {
  const s = await requireStaff();
  if (!can(s.actor, 'staff.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [people, assignments, locs] = await Promise.all([
    withOrg((tx) => tx.select().from(staff).orderBy(asc(staff.code)), orgId),
    staffRoleRows(orgId),
    listLocations(orgId),
  ]);
  const locCode = new Map(locs.map((l) => [l.id, l.code]));

  return (
    <>
      <div className="adm-between">
        <h1>Staff</h1>
        <a className="adm-btn" href="/admin/staff/new">Add staff member</a>
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th>Email</th><th>Roles</th><th>Two-factor</th><th>Last sign-in</th><th>Status</th></tr></thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id}>
                <td><a href={`/admin/staff/${p.id}`}>{p.code}</a></td>
                <td><a href={`/admin/staff/${p.id}`}>{p.name}</a></td>
                <td>{p.email}</td>
                <td>
                  {assignments.filter((a) => a.staffId === p.id).map((a) => (
                    <span key={a.id} className="adm-pill" style={{ marginRight: 4 }}>
                      {ROLE_NAMES[a.role as RoleKey]?.en ?? a.role} · {a.locationId ? locCode.get(a.locationId) : 'all'}
                    </span>
                  ))}
                </td>
                <td>{p.totpEnabledAt ? <span className="adm-pill ok">On</span> : <span className="adm-pill warn">Not set up</span>}</td>
                <td>{fmtDate(p.lastLoginAt)}</td>
                <td>{p.status === 'active' ? <span className="adm-pill ok">Active</span> : <span className="adm-pill bad">Deactivated</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
