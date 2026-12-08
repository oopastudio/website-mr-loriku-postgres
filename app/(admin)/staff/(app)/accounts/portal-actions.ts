'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { decideApplication, PortalError } from '@/modules/portal/auth';

// Business and reseller applications from the website. The module checks account.approve, updates the
// company's users and emails them, and writes the audit row; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

export async function decideApplicationAction(f: FormData) {
  const { actor } = await requireStaff();
  const companyId = Math.round(Number(str(f, 'companyId')));
  const decision = str(f, 'decision') === 'approve' ? 'approve' : 'decline';
  const path = '/staff/accounts';
  let target = back(path, { ok: decision === 'approve' ? 'Approved. Their users can sign in now and have been emailed.' : 'Declined. They have been emailed.' });
  try {
    await decideApplication(actor, companyId, decision, str(f, 'note') || undefined);
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof PortalError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}
