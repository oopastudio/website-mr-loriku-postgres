import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { decide } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { createStaffAction } from '../../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { RoleFields } from '../RoleFields';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Add staff member') };
}

export default async function NewStaff({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  const d = decide(s.actor, 'staff.manage');
  if (d.outcome === 'deny') return <NotAllowed />;
  const roles = d.outcome === 'limited' ? ((d.rule.roles as RoleKey[]) ?? []) : ROLES;
  const locations = await listLocations(s.actor.organisationId);
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/admin/staff">{tr('Back')}</a></p>
      <h1>{tr('Add staff member')}</h1>
      <Flash {...await searchParams} />
      <form className="adm-form adm-card" action={createStaffAction}>
        <label>{tr('Full name')}<input name="name" required /></label>
        <label>{tr('Email')}<input name="email" type="email" required /></label>
        <label>
          {tr('Temporary password')} <small>{tr('At least 10 characters. They sign in with it, then set up two-factor.')}</small>
          <input name="password" type="password" minLength={10} autoComplete="new-password" required />
        </label>
        {/* No PIN here: the system picks one on their page and shows it once (QA loop 2026-12-03, B4-2) */}
        <p className="adm-muted" style={{ margin: 0 }}>{tr('To give them a till PIN, open their page after adding them.')}</p>
        <label>
          {tr('Language')}
          <select name="language" defaultValue="tet"><option value="tet">Tetun</option><option value="en">English</option></select>
        </label>
        <RoleFields roles={roles} locations={locations} language={s.staff.language} tr={tr} />
        <div><button className="adm-btn">{tr('Add staff member')}</button></div>
      </form>
    </>
  );
}
