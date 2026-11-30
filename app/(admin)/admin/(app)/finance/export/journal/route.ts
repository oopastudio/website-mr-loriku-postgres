import { getStaffSession } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError } from '@/modules/approvals/service';
import { authoriseExport, ExportNeedsApproval } from '@/modules/finance/exports';
import { journal, JOURNAL_HEADER, journalRow } from '@/modules/finance/journal';
import { trFor } from '@/lib/i18n/tr';

// The CSV journal for the accounting software: data.export, with approval above the row limit; logged.
// Text that could start a formula is neutralised; plain numbers (negatives too) stay numbers (29 Nov test, Low)
const NUMBER = /^-?\d+(\.\d+)?$/;
const cell = (v: unknown) => { const s = v == null ? '' : String(v); return NUMBER.test(s) ? s : `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
const isDay = (d: string | null) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);

export async function GET(req: Request) {
  const s = await getStaffSession();
  if (!s?.twoFactorPassed) return new Response('Sign in first', { status: 401 });
  const tr = trFor(s.staff.language);
  const q = new URL(req.url).searchParams;
  const from = q.get('from'), to = q.get('to');
  if (!isDay(from) || !isDay(to) || from! > to!) return new Response(tr('Choose a date range'), { status: 400 });
  try {
    const lines = await withOrg(async (tx) => {
      const l = await journal(tx, from!, to!);
      await authoriseExport(tx, s.actor, { refId: `journal:${from}:${to}`, rows: l.length, approvalId: Number(q.get('approval')) || null, range: { from, to } });
      return l;
    }, s.actor.organisationId);
    const csv = [JOURNAL_HEADER, ...lines.map(journalRow)].map((r) => r.map(cell).join(',')).join('\r\n');
    return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="journal_${from}_${to}.csv"`, 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof PermissionDenied) return new Response(tr('Your role doesn’t include exports.'), { status: 403 });
    if (e instanceof ExportNeedsApproval || e instanceof ApprovalError) return new Response(tr.msg(e.message), { status: 403 });
    throw e;
  }
}
