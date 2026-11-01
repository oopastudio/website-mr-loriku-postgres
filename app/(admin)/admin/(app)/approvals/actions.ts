'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError, decideRequest, markRead } from '@/modules/approvals/service';

export async function decideAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(f.get('id'));
  const decision = f.get('decision') === 'reject' ? 'reject' : 'approve';
  const amount = String(f.get('approvedAmount') ?? '').trim();
  let target = `/admin/approvals/${id}?ok=${decision === 'approve' ? 'Approved.' : 'Rejected.'}`;
  try {
    await withOrg((tx) => decideRequest(tx, actor, id, { decision, note: String(f.get('note') ?? ''), approvedAmountCents: amount ? Math.round(Number(amount) * 100) : undefined }), actor.organisationId);
  } catch (e) {
    if (e instanceof PermissionDenied) target = `/admin/approvals/${id}?error=not_allowed`;
    else if (e instanceof ApprovalError) target = `/admin/approvals/${id}?error=${encodeURIComponent(e.message)}`;
    else throw e;
  }
  redirect(target);
}

export async function markReadAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = f.get('id');
  await markRead(actor, id ? [Number(id)] : 'all');
  const to = String(f.get('href') || '/admin/notifications');
  redirect(to.startsWith('/admin') ? to : '/admin/notifications');
}
