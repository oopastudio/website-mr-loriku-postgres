import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { ConnectorError, finishConnect } from '@/modules/finance/connectors';
import { XERO_STATE_COOKIE as STATE_COOKIE, XeroError } from '@/modules/finance/xero';

// Xero sends the Owner back here after they sign in and pick the organisation. The state cookie set by
// connectXeroAction must match, so a link from elsewhere can't attach a different Xero organisation.

export async function GET(req: NextRequest) {
  const { actor } = await requireStaff();
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: '/admin/settings/accounting' });
  const p = req.nextUrl.searchParams;
  const to = (q: Record<string, string>) => NextResponse.redirect(new URL(`/admin/settings/accounting?${new URLSearchParams(q)}`, req.nextUrl.origin));
  if (p.get('error')) return to({ error: p.get('error') === 'access_denied' ? 'Xero access was not given.' : `Xero: ${p.get('error')}` });
  if (!expected || p.get('state') !== expected || !p.get('code')) return to({ error: 'That Xero sign-in link has expired. Connect again.' });
  try {
    const org = await finishConnect(actor, p.get('code')!);
    return to({ ok: `Connected to ${org.tenantName}.` });
  } catch (e) {
    if (e instanceof PermissionDenied) return to({ error: 'not_allowed' });
    if (e instanceof ConnectorError || e instanceof XeroError) return to({ error: e.message });
    throw e;
  }
}
