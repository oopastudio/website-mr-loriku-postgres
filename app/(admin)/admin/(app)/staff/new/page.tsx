import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { decide } from '@/lib/permissions';
import { ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { createStaffAction } from '../../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { RoleFields } from '../RoleFields';

export const metadata: Metadata = { title: 'Add staff member' };

export default async function NewStaff({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  const d = decide(s.actor, 'staff.manage');
  if (d.outcome === 'deny') return <NotAllowed />;
  const roles = d.outcome === 'limited' ? ((d.rule.roles as RoleKey[]) ?? []) : ROLES;
  const locations = await listLocations(s.actor.organisationId);

  return (
    <>
      <p><a href="/admin/staff">← Staff</a></p>
      <h1>Add staff member</h1>
      <Flash {...await searchParams} />
      <form className="adm-form adm-card" action={createStaffAction}>
        <label>Full name<input name="name" required /></label>
        <label>Email<input name="email" type="email" required /></label>
        <label>
          Temporary password <small>At least 10 characters. They sign in with it, then set up two-factor.</small>
          <input name="password" type="password" minLength={10} autoComplete="new-password" required />
        </label>
        <label>
          Till PIN <small>Optional. 4 digits, unique to them.</small>
          <input name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="off" />
        </label>
        <label>
          Language
          <select name="language" defaultValue="tet"><option value="tet">Tetun</option><option value="en">English</option></select>
        </label>
        <RoleFields roles={roles} locations={locations} language={s.staff.language} />
        <div><button className="adm-btn">Add staff member</button></div>
      </form>
    </>
  );
}
