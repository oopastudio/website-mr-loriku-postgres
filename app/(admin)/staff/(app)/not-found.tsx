import { staffTr } from '@/lib/i18n/server';

// A record that doesn't exist (or that this role may not see), inside the staff shell so the menu stays
// (pre-production test 13 Dec, #12).
export default async function StaffAppNotFound() {
  const tr = await staffTr();
  return (
    <>
      <h1>{tr('Not found')}</h1>
      <p className="adm-muted">{tr('This record doesn’t exist, was removed, or your role can’t open it. Check the link, or find it from the list.')}</p>
      <div className="adm-row"><a className="adm-btn ghost" href="/staff">{tr('Back to the dashboard')}</a></div>
    </>
  );
}
