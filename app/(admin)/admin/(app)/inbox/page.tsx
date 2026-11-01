import type { Metadata } from 'next';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { messages } from '@/modules/messaging/schema';
import { listConversations } from '@/modules/messaging/service';
import { consents } from '@/modules/portal/schema';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { fmtDate } from '../data';

export const metadata: Metadata = { title: 'Inbox' };

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ status?: string; mine?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'inbox.reply')) return <NotAllowed />;
  const sp = await searchParams;
  const status = sp.status === 'closed' ? 'closed' : sp.status === 'all' ? undefined : 'open';
  const mine = sp.mine === '1';
  const rows = await listConversations(s.actor, { status, mine });
  const ids = rows.map((r) => r.id);
  const phones = [...new Set(rows.map((r) => r.phone))];
  const staffIds = [...new Set(rows.map((r) => r.assignedTo).filter((x): x is number => x != null))];
  const { last, stopped, names } = await withOrg(async (tx) => {
    const last = ids.length ? await tx.selectDistinctOn([messages.conversationId], { conversationId: messages.conversationId, body: messages.body, direction: messages.direction, attachments: messages.attachments })
      .from(messages).where(and(inArray(messages.conversationId, ids), ne(messages.direction, 'note'))).orderBy(messages.conversationId, desc(messages.createdAt)) : [];
    const cons = phones.length ? await tx.select({ phone: consents.phone, granted: consents.granted }).from(consents).where(and(eq(consents.kind, 'whatsapp'), inArray(consents.phone, phones))).orderBy(desc(consents.id)) : [];
    const latest = new Map<string, boolean>();
    for (const c of cons) if (c.phone && !latest.has(c.phone)) latest.set(c.phone, c.granted);
    const names = staffIds.length ? await tx.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, staffIds)) : [];
    return { last: new Map(last.map((m) => [m.conversationId, m])), stopped: new Set([...latest].filter(([, g]) => !g).map(([p]) => p)), names: new Map(names.map((n) => [n.id, n.name])) };
  }, s.actor.organisationId);
  const unread = rows.reduce((n, r) => n + (r.unread ? 1 : 0), 0);

  return (
    <>
      <div className="adm-between">
        <h1>Inbox</h1>
        {unread > 0 && <span className="adm-pill warn">{unread} unread</span>}
      </div>
      <p className="adm-muted">WhatsApp conversations with customers. {can(s.actor, 'inbox.view_all') ? 'You see every conversation.' : 'You see conversations assigned to you and ones nobody has taken yet.'}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <select name="status" defaultValue={sp.status ?? 'open'} aria-label="Status">
          <option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option>
        </select>
        <label className="adm-check"><input type="checkbox" name="mine" value="1" defaultChecked={mine} /> Only mine</label>
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Customer</th><th>Last message</th><th>When</th><th>Assigned to</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const m = last.get(c.id);
              const preview = m ? (m.body ?? (m.attachments[0] ? `[${m.attachments[0].kind}]` : '')) : '';
              return (
                <tr key={c.id}>
                  <td>
                    <a href={`/admin/inbox/${c.id}`}>{c.unread ? <b>{c.name ?? c.phone}</b> : c.name ?? c.phone}</a>
                    {c.unread > 0 && <> <span className="adm-pill warn">{c.unread} new</span></>}
                    <div className="adm-sub">{c.name ? c.phone : ''}{stopped.has(c.phone) ? <>{c.name ? ' · ' : ''}<span className="adm-pill bad">opted out</span></> : null}</div>
                  </td>
                  <td style={{ maxWidth: 360 }}>{m?.direction === 'out' && <span className="adm-sub">You: </span>}<span style={{ overflowWrap: 'anywhere' }}>{preview.length > 120 ? `${preview.slice(0, 120)}…` : preview}</span></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.lastMessageAt)}</td>
                  <td>{c.assignedTo ? (c.assignedTo === s.actor.staffId ? 'You' : names.get(c.assignedTo) ?? '—') : <span className="adm-muted">Nobody</span>}</td>
                  <td><span className={`adm-pill ${c.status === 'open' ? 'ok' : ''}`}>{c.status}</span></td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">{status === 'open' ? 'No open conversations.' : 'No conversations.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
