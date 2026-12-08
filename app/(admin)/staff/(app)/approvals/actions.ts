'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { eq } from 'drizzle-orm';
import { approvalRequests } from '@/modules/approvals/schema';
import { ApprovalError, decideRequest, markRead } from '@/modules/approvals/service';
import { moneyCents, MONEY_INPUT_ERROR } from '@/lib/money-input';

export async function decideAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = Number(f.get('id'));
  // Never default: a form that lost its button value must not approve (29 Nov test, H1)
  const raw = f.get('decision');
  if (raw !== 'approve' && raw !== 'reject') redirect(`/staff/approvals/${id}?error=${encodeURIComponent('Choose Approve or Reject. Nothing was changed.')}`);
  const decision = raw;
  const amount = String(f.get('approvedAmount') ?? '').trim();
  let target = `/staff/approvals/${id}?ok=${decision === 'approve' ? 'Approved.' : 'Rejected.'}`;
  try {
    await withOrg(async (tx) => {
      // A lower deposit gives more away, so a deposit change is approved as asked or rejected (29 Nov round 2, R2-L2)
      const [r] = amount ? await tx.select({ type: approvalRequests.type }).from(approvalRequests).where(eq(approvalRequests.id, id)) : [];
      // "12,50" is $12.50, not $1,250 (QA loop 2026-12-03, SO3-1)
      const cents = amount && r?.type !== 'deposit_change' ? moneyCents(amount) : undefined;
      if (cents !== undefined && !Number.isFinite(cents)) throw new ApprovalError(MONEY_INPUT_ERROR);
      return decideRequest(tx, actor, id, { decision, note: String(f.get('note') ?? ''), approvedAmountCents: cents });
    }, actor.organisationId);
  } catch (e) {
    if (e instanceof PermissionDenied) target = `/staff/approvals/${id}?error=not_allowed`;
    else if (e instanceof ApprovalError) target = `/staff/approvals/${id}?error=${encodeURIComponent(e.message)}`;
    else throw e;
  }
  redirect(target);
}

export async function approveRequestAction(f: FormData) {
  f.set('decision', 'approve');
  return decideAction(f);
}

export async function rejectRequestAction(f: FormData) {
  f.set('decision', 'reject');
  return decideAction(f);
}

export async function markReadAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = f.get('id');
  await markRead(actor, id ? [Number(id)] : 'all');
  const to = String(f.get('href') || '/staff/notifications');
  redirect(to.startsWith('/staff') ? to : '/staff/notifications');
}
