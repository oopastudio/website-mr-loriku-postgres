import type { Metadata } from 'next';
import { roleName } from '@/lib/permissions/matrix';
import { eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { staffTr } from '@/lib/i18n/server';
import { PERMISSIONS, ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { rolePermissions, roles } from '@/modules/identity/schema';
import { canRoles } from '../access';
import { NotAllowed } from '../NotAllowed';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Roles and permissions') };
}

// Read-only view of the permission matrix as stored in the database (seeded from lib/permissions/matrix.ts).
// Changing the matrix is a code change with tests, not a screen, so it can't drift silently.
export default async function RolesPage() {
  const s = await requireStaff();
  if (!canRoles(s.actor)) return <NotAllowed />;
  const rows = await withOrg(
    (tx) => tx.select({ role: roles.key, permission: rolePermissions.permission, effect: rolePermissions.effect, rule: rolePermissions.rule }).from(rolePermissions).innerJoin(roles, eq(roles.id, rolePermissions.roleId)),
    s.actor.organisationId,
  );
  const cell = new Map(rows.map((r) => [`${r.role}|${r.permission}`, r]));
  const tr = await staffTr();
  const mine = new Set(s.actor.roles.map((r) => r.role));

  return (
    <>
      <h1>{tr('Roles and permissions')}</h1>
      <p className="adm-muted">
        {tr('✓ allowed')} · <span className="adm-pill warn">{tr('Approval')}</span> {tr('becomes a request for a Manager or Owner')} · <span className="adm-pill lim">{tr('Limited')}</span> {tr('allowed within a rule (hover for it)')} · {tr('– not allowed. Your roles are highlighted.')}
      </p>
      <div className="adm-table-wrap" style={{ maxHeight: '75vh' }}>
        <table className="adm-table">
          <thead>
            <tr>
              <th>{tr('Permission')}</th>
              {ROLES.map((r) => <th key={r} style={mine.has(r) ? { color: 'var(--accent)' } : undefined}>{roleName(r, s.staff.language)}</th>)}
            </tr>
          </thead>
          <tbody>
            {PERMISSIONS.map((p) => (
              <tr key={p}>
                <td><code>{p}</code></td>
                {ROLES.map((r: RoleKey) => {
                  const c = cell.get(`${r}|${p}`);
                  return (
                    <td key={r}>
                      {!c ? <span className="adm-muted">–</span>
                        : c.effect === 'allow' ? '✓'
                        : c.effect === 'approval' ? <span className="adm-pill warn">{tr('Approval')}</span>
                        : <span className="adm-pill lim" title={JSON.stringify(c.rule)}>{tr('Limited')}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
