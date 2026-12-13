import { clientIp, getStaffSession } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { exportNewsletterSignups } from '@/modules/enquiries/service';

// Newsletter sign-ups as CSV (pre-production test 13 Dec 2026, finding 15): until Mailchimp is connected the
// Owner downloads this and imports it there. Same pattern as the other staff exports: customer.export (Owner),
// audited, formulas neutralised.
const cell = (v: unknown) => {
  const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET() {
  const s = await getStaffSession();
  if (!s?.twoFactorPassed) return new Response('Sign in first', { status: 401 });
  let rows;
  try {
    rows = await exportNewsletterSignups(s.actor, { ip: await clientIp() });
  } catch (e) {
    if (e instanceof PermissionDenied) return new Response('Your role can’t export customer data', { status: 403 });
    throw e;
  }
  const head = ['email', 'tags', 'source', 'consent_at', 'updated_at'];
  const lines = rows.map((r) => [r.email, r.tags, r.source, r.consentAt, r.updatedAt].map(cell).join(','));
  return new Response([head.join(','), ...lines].join('\r\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="newsletter-signups_${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' },
  });
}
