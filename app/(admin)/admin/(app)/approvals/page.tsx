import type { Metadata } from 'next';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { approvalRequests } from '@/modules/approvals/schema';
import { TYPES } from '@/modules/approvals/service';
import { staff } from '@/modules/identity/schema';
import { fmtDate } from '../data';
import { withParams } from '../Pager';

export const metadata: Metadata = { title: 'Approvals' };
const PILL: Record<string, string> = { pending: 'warn', approved: 'ok', approved_with_changes: 'ok', completed: 'ok', rejected: 'bad', expired: '', cancelled: '' };
const money = (c: number | null) => (c == null ? '' : `$${(c / 100).toFixed(2)}`);

// Everyone sees their own requests; Managers and the Owner see everyone's.
export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const s = await requireStaff();
  const approver = s.actor.roles.some((r) => r.role === 'owner' || r.role === 'manager');
  const show = (await searchParams).show ?? 'pending';
  const statuses = show === 'pending' ? ['pending'] : show === 'open' ? ['approved', 'approved_with_changes'] : null;
  const rows = await withOrg((tx) => tx.select({ r: approvalRequests, by: staff.name }).from(approvalRequests).leftJoin(staff, eq(staff.id, approvalRequests.requestedBy))
    .where(sql`${statuses ? inArray(approvalRequests.status, statuses) : sql`true`} and ${approver ? sql`true` : eq(approvalRequests.requestedBy, s.staff.id)}`)
    .orderBy(desc(approvalRequests.id)).limit(100), s.actor.organisationId);
  return (
    <>
      <h1>Approvals</h1>
      <p className="adm-muted">{approver ? 'Requests from the till and the back office. Nobody approves their own request; an approval is single-use and expires 30 minutes after the decision.' : 'Your requests.'}</p>
      <div className="adm-row" style={{ marginBottom: 14 }}>
        {[['pending', 'Waiting'], ['open', 'Approved, not used yet'], ['all', 'All']].map(([k, label]) => (
          <a key={k} className={`adm-btn small ${show === k ? '' : 'ghost'}`} href={withParams('/admin/approvals', { show: k })}>{label}</a>
        ))}
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>What</th><th>Asked by</th><th>Reason</th><th className="adm-num">Amount</th><th>When</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map(({ r, by }) => (
              <tr key={r.id}>
                <td><a href={`/admin/approvals/${r.id}`}>{r.number}</a></td>
                <td>{TYPES[r.type as keyof typeof TYPES]?.label ?? r.type}</td>
                <td>{by}</td>
                <td>{r.reason}{r.note && <div className="adm-sub">{r.note}</div>}</td>
                <td className="adm-num">{money(r.amountCents)}</td>
                <td>{fmtDate(r.createdAt)}</td>
                <td><span className={`adm-pill ${PILL[r.status] ?? ''}`}>{r.status.replace(/_/g, ' ')}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="adm-muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
