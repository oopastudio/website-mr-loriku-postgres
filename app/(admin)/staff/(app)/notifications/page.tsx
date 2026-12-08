import type { Metadata } from 'next';
import { and, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { staffTr } from '@/lib/i18n/server';
import { notifications } from '@/modules/approvals/schema';
import { markReadAction } from '../approvals/actions';
import { fmtDate } from '../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Notifications') };
}

export default async function NotificationsPage() {
  const s = await requireStaff();
  const rows = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.recipientStaffId, s.staff.id))).orderBy(desc(notifications.id)).limit(100), s.actor.organisationId);
  const tr = await staffTr();
  return (
    <>
      <div className="adm-between">
        <h1>{tr('Notifications')}</h1>
        {rows.some((r) => !r.readAt) && <form action={markReadAction}><button className="adm-btn ghost">{tr('Mark all read')}</button></form>}
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <tbody>
            {rows.map((n) => (
              <tr key={n.id} style={n.readAt ? undefined : { background: 'var(--accent-tint)' }}>
                <td style={{ width: 8 }}>{!n.readAt && <span className="adm-dot" aria-label={tr('Unread')} />}</td>
                <td><b>{tr.msg(n.title)}</b>{n.body && <div className="adm-sub">{tr.msg(n.body)}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(n.createdAt, tr.lang)}</td>
                <td style={{ textAlign: 'right' }}>
                  <form action={markReadAction} className="adm-inline">
                    <input type="hidden" name="id" value={n.id} />
                    <input type="hidden" name="href" value={n.href ?? ''} />
                    <button className="adm-btn ghost small">{n.href ? tr('Open') : tr('Mark read')}</button>
                  </form>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td className="adm-muted">{tr('Nothing yet.')}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
