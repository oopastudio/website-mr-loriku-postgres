import { staffTr } from '@/lib/i18n/server';
import { AuthCard } from './AuthCard';

// Back-office pages outside the staff shell (labels, dockets print, sign-in) that can't find what they were
// asked for, e.g. /staff/labels without ?item: the branded card instead of Next's bare 404 (pre-production test 13 Dec, #12).
export default async function StaffNotFound() {
  const tr = await staffTr();
  return (
    <AuthCard>
      <h1>{tr('Not found')}</h1>
      <p className="adm-muted">{tr('This page needs a record that doesn’t exist, or the link is missing part of its address.')}</p>
      <a className="adm-btn" href="/staff">{tr('Back to the dashboard')}</a>
    </AuthCard>
  );
}
