import type { Metadata } from 'next';
import { and, desc, eq, inArray, like, lt, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { auditEvents } from '@/lib/audit/schema';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { staff } from '@/modules/identity/schema';
import { NotAllowed } from '../NotAllowed';
import { fmtDate } from '../data';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Audit log') };
}
const PAGE = 50;

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; before?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'audit.view')) return <NotAllowed />;
  const { action, before } = await searchParams;
  const where: SQL[] = [];
  if (action) where.push(like(auditEvents.action, `${action.replace(/[%_]/g, '')}%`));
  if (before && /^\d+$/.test(before)) where.push(lt(auditEvents.id, Number(before)));
  const rows = await withOrg(
    (tx) => tx.select({ e: auditEvents, actor: staff.name }).from(auditEvents).leftJoin(staff, eq(staff.id, auditEvents.actorStaffId)).where(where.length ? and(...where) : undefined).orderBy(desc(auditEvents.id)).limit(PAGE),
    s.actor.organisationId,
  );
  // Who approved, beside who asked: an approval entry's actor is the requester (QA loop 2026-12-03, L1 F-12)
  const approverIds = [...new Set(rows.map((r) => r.e.approverStaffId).filter((x): x is number => !!x))];
  const approvers = new Map(approverIds.length ? (await withOrg((tx) => tx.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, approverIds)), s.actor.organisationId)).map((x) => [x.id, x.name]) : []);
  const last = rows.at(-1)?.e.id;
  const tr = await staffTr();

  return (
    <>
      <h1>{tr('Audit log')}</h1>
      <p className="adm-muted">{tr('Every controlled action, newest first. Entries can’t be edited or deleted.')}</p>
      <form className="adm-row" style={{ marginBottom: 16 }}>
        <input name="action" placeholder={tr('Filter by action, e.g. auth. or staff.')} defaultValue={action} style={{ maxWidth: 320 }} />
        <button className="adm-btn ghost">{tr('Filter')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>#</th><th>{tr('When')}</th><th>{tr('Action')}</th><th>{tr('Actor')}</th><th>{tr('Entity')}</th><th>{tr('Before')}</th><th>{tr('After')}</th><th>IP</th></tr></thead>
          <tbody>
            {rows.map(({ e, actor }) => (
              <tr key={e.id}>
                <td>{e.id}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.createdAt, tr.lang)}</td>
                <td><code>{e.action}</code></td>
                <td>{actor ?? '—'}{e.approverStaffId && approvers.has(e.approverStaffId) && <div className="adm-sub">{e.action === 'approval.reject' ? tr('Declined by {name}', { name: approvers.get(e.approverStaffId)! }) : tr('Approved by {name}', { name: approvers.get(e.approverStaffId)! })}</div>}</td>
                <td>{e.entityType} {e.entityId}</td>
                <td><code className="adm-json">{e.before ? JSON.stringify(e.before) : ''}</code></td>
                <td><code className="adm-json">{e.after ? JSON.stringify(e.after) : ''}</code></td>
                <td>{e.ip}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={8}>{tr('No entries.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {rows.length === PAGE && last && (
        <p><a href={`/admin/audit?${new URLSearchParams({ ...(action ? { action } : {}), before: String(last) })}`}>{tr('Older')}</a></p>
      )}
    </>
  );
}
