'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError, requestApproval } from '@/modules/approvals/service';
import { REPORTS, reportExportRef, type ReportKey } from './access';

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** The Accountant asks the Owner to approve a report export above their row limit (29 Nov test, M13). */
export async function requestReportExportAction(f: FormData) {
  const { actor } = await requireStaff();
  const key = String(f.get('r') ?? '') as ReportKey;
  const from = String(f.get('from') ?? ''), to = String(f.get('to') ?? '');
  const locationId = Number(f.get('location')) || null;
  const back = new URLSearchParams({ r: key, from, to });
  if (locationId) back.set('location', String(locationId));
  try {
    if (!(key in REPORTS) || key === 'day' || !isDay(from) || !isDay(to)) throw new ApprovalError('Choose the report and dates again.');
    await withOrg((tx) => requestApproval(tx, actor, {
      type: 'export', refType: 'export', refId: reportExportRef(key, { from, to, locationId }),
      details: { kind: 'report', number: REPORTS[key].label, from, to, locationId, rows: Number(f.get('rows')) || null }, reason: String(f.get('reason') ?? ''), note: String(f.get('note') ?? ''),
    }), actor.organisationId);
    back.set('ok', 'Asked for approval. The Owner has been notified.');
  } catch (e) {
    if (e instanceof PermissionDenied) back.set('error', 'not_allowed');
    else if (e instanceof ApprovalError) back.set('error', e.message);
    else throw e;
  }
  redirect(`/staff/reports?${back}`);
}
