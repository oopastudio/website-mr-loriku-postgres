'use server';

import { redirect } from 'next/navigation';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { withOrg } from '@/lib/db/client';
import { ApprovalError, requestApproval } from '@/modules/approvals/service';
import { closePeriod, FinanceError, ignoreLine, importStatement, isLockConflict, LOCK_CONFLICT_MESSAGE, markReceived, matchLine, matchLineToSales, reopenPeriod, ReusedReference } from '@/modules/finance/service';

const back = (path: string, p: Record<string, string>) => `${path}?${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>): Promise<never> {
  let target = back(path, { ok });
  try {
    await fn();
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof FinanceError) target = back(path, { error: e.message });
    else if (isLockConflict(e)) target = back(path, { error: LOCK_CONFLICT_MESSAGE }); // (QA loop 2026-12-03, L1 F-5)
    else throw e;
  }
  redirect(target);
}

export async function importStatementAction(f: FormData) {
  const { actor } = await requireStaff();
  const file = f.get('file');
  let target: string;
  try {
    if (!(file instanceof File) || !file.size) throw new FinanceError('Choose the CSV file from the bank.');
    if (file.size > 5_000_000) throw new FinanceError('That file is over 5 MB.');
    const r = await importStatement(actor, { account: String(f.get('account') ?? ''), fileName: file.name, csv: await file.text() }, { ip: await clientIp() });
    // Say how many lines were already there, so a re-import doesn't read as a doubled statement (QA loop 2026-12-03, L1 F-4)
    target = back('/admin/finance/bank', { ok: r.newLines === 0 ? `Nothing new: all ${r.lines} lines in this file were imported before.` : `${r.lines} lines read: ${r.newLines} new, ${r.lines - r.newLines} already imported, ${r.matched} matched automatically.` });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back('/admin/finance/bank', { error: 'not_allowed' });
    else if (e instanceof FinanceError) target = back('/admin/finance/bank', { error: e.message });
    else if (isLockConflict(e)) target = back('/admin/finance/bank', { error: LOCK_CONFLICT_MESSAGE }); // (QA loop 2026-12-03, L1 F-5)
    else throw e;
  }
  redirect(target);
}

export async function matchAction(f: FormData) {
  const { actor } = await requireStaff();
  // A chosen transfer of the same amount, or sale numbers typed in (one transfer can pay several sales) (29 Nov test, R2-M7)
  const sales = String(f.get('sales') ?? '').trim();
  const lineId = Number(f.get('lineId'));
  await run('/admin/finance/bank', 'Matched.', () => (sales ? matchLineToSales(actor, lineId, sales) : matchLine(actor, lineId, Number(f.get('paymentId')))));
}

export async function markReceivedAction(f: FormData) {
  const { actor } = await requireStaff();
  const paymentId = Number(f.get('paymentId')), reference = String(f.get('reference') ?? '');
  let target = back('/admin/finance/bank', { ok: 'Marked as received.' });
  try {
    await markReceived(actor, paymentId, reference, { confirmReused: f.get('confirmReused') === '1' });
  } catch (e) {
    // A reused reference comes back to the same row with a box to confirm it (29 Nov test, R2-M7)
    if (e instanceof ReusedReference) target = back('/admin/finance/bank', { error: e.message, confirm: String(paymentId), ref: reference.trim() });
    else if (e instanceof PermissionDenied) target = back('/admin/finance/bank', { error: 'not_allowed' });
    else if (e instanceof FinanceError) target = back('/admin/finance/bank', { error: e.message });
    else if (isLockConflict(e)) target = back('/admin/finance/bank', { error: LOCK_CONFLICT_MESSAGE }); // (QA loop 2026-12-03, L1 F-5)
    else throw e;
  }
  redirect(target);
}

export async function ignoreAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/finance/bank', 'Line set aside.', () => ignoreLine(actor, Number(f.get('lineId')), String(f.get('note') ?? '')));
}

export async function closePeriodAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/finance/periods', `${f.get('period')} closed.`, () => closePeriod(actor, String(f.get('period')), {}));
}

export async function reopenPeriodAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/finance/periods', `${f.get('period')} reopened.`, () => reopenPeriod(actor, String(f.get('period')), String(f.get('reason') ?? '')));
}

export async function requestExportAction(f: FormData) {
  const { actor } = await requireStaff();
  const from = String(f.get('from') ?? ''), to = String(f.get('to') ?? '');
  const path = `/admin/finance/export?${new URLSearchParams({ from, to })}`;
  let target = `${path}&ok=${encodeURIComponent('Asked for approval. The Owner has been notified.')}`;
  try {
    await withOrg((tx) => requestApproval(tx, actor, { type: 'export', refType: 'export', refId: `journal:${from}:${to}`, details: { kind: 'journal', from, to, rows: Number(f.get('rows')) || null }, reason: String(f.get('reason') ?? ''), note: String(f.get('note') ?? '') }), actor.organisationId);
  } catch (e) {
    if (e instanceof PermissionDenied) target = `${path}&error=not_allowed`;
    else if (e instanceof ApprovalError) target = `${path}&error=${encodeURIComponent(e.message)}`;
    else throw e;
  }
  redirect(target);
}
