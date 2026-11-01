import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { staff } from '@/modules/identity/schema';
import { openConversation, REPLY_WINDOW_MS, TEMPLATES } from '@/modules/messaging/service';
import { companyUsers, customerAccounts } from '@/modules/portal/schema';
import { orders } from '@/modules/sales/schema';
import { money } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { assignAction, noteAction, replyAction, statusAction, templateAction } from '../actions';
import { phone } from '@/lib/format';

export const metadata: Metadata = { title: 'Conversation' };
const STATUS_PILL: Record<string, string> = { queued: 'warn', sent: '', delivered: 'lim', read: 'ok', failed: 'bad' };

function timeLeft(ms: number) {
  const h = Math.floor(ms / 3_600_000), m = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
  return h ? `${h} h ${m} min` : `${m} min`;
}

export default async function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'inbox.reply')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const data = await openConversation(s.actor, id);
  if (!data) notFound();
  const { conversation: c, messages: msgs, canFreeReply, optedOut } = data;
  const viewAll = can(s.actor, 'inbox.view_all');
  const staffIds = [...new Set([c.assignedTo, ...msgs.map((m) => m.staffId)].filter((x): x is number => x != null))];
  const extra = await withOrg(async (tx) => {
    const names = staffIds.length ? await tx.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, staffIds)) : [];
    const team = viewAll ? await tx.select({ id: staff.id, name: staff.name }).from(staff).where(eq(staff.status, 'active')).orderBy(asc(staff.name)) : [];
    if (!c.accountId) return { names, team, account: null, company: null, recent: [] };
    const [account] = await tx.select().from(customerAccounts).where(eq(customerAccounts.id, c.accountId));
    const [company] = await tx.select({ id: companies.id, name: companies.name, code: companies.code }).from(companyUsers).innerJoin(companies, eq(companies.id, companyUsers.companyId)).where(eq(companyUsers.accountId, c.accountId)).limit(1);
    const recent = await tx.select({ id: orders.id, number: orders.number, createdAt: orders.createdAt, totalCents: orders.totalCents, status: orders.status, paymentStatus: orders.paymentStatus })
      .from(orders).where(eq(orders.accountId, c.accountId)).orderBy(desc(orders.createdAt)).limit(5);
    return { names, team, account: account ?? null, company: company ?? null, recent };
  }, s.actor.organisationId);
  const name = new Map(extra.names.map((n) => [n.id, n.name]));
  const leftMs = c.lastInboundAt ? REPLY_WINDOW_MS - (Date.now() - c.lastInboundAt.getTime()) : 0;
  const mine = c.assignedTo === s.actor.staffId;
  const { account, company, recent } = extra;

  return (
    <>
      <p><a href="/admin/inbox">← Inbox</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{c.name ?? c.phone}</h1>
          <div className="adm-sub">{phone(c.phone)} · {c.status === 'open' ? 'open' : 'closed'} · {c.assignedTo ? `assigned to ${mine ? 'you' : name.get(c.assignedTo) ?? 'someone else'}` : 'not assigned'}</div>
        </div>
        <div className="adm-row">
          {!mine && <form action={assignAction}><input type="hidden" name="conversationId" value={c.id} /><input type="hidden" name="assignedTo" value="me" /><button className="adm-btn ghost">Assign to me</button></form>}
          <form action={statusAction}>
            <input type="hidden" name="conversationId" value={c.id} /><input type="hidden" name="status" value={c.status === 'open' ? 'closed' : 'open'} />
            <button className="adm-btn ghost">{c.status === 'open' ? 'Close conversation' : 'Reopen conversation'}</button>
          </form>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-two">
        <div>
          <div className="adm-card" style={{ padding: 0 }}>
            <div className="adm-thread">
              {[...msgs].reverse().map((m) => (
                <div key={m.id} className={`adm-bubble ${m.direction === 'out' ? 'out' : m.direction === 'note' ? 'note' : ''}`}>
                  {m.direction === 'note' && <b>Note · </b>}
                  {m.template && <span className="adm-pill lim">template</span>} {m.body}
                  {m.attachments.length > 0 && (
                    <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
                      {m.attachments.map((a, i) => <li key={i}>{a.name ?? a.kind} <span className="adm-sub">({a.kind}, media {a.ref})</span></li>)}
                    </ul>
                  )}
                  <span className="adm-sub">
                    {fmtDate(m.createdAt)}
                    {m.staffId ? ` · ${name.get(m.staffId) ?? 'Staff'}` : ''}
                    {m.direction === 'out' && <> · <span className={`adm-pill ${STATUS_PILL[m.status] ?? ''}`}>{m.status}</span></>}
                  </span>
                </div>
              ))}
              {!msgs.length && <p className="adm-muted" style={{ margin: 0 }}>No messages yet.</p>}
            </div>
          </div>

          <section className="adm-card" style={{ marginTop: 16 }}>
            {optedOut ? (
              <p className="adm-msg bad" style={{ margin: 0 }}>This customer replied STOP. Nothing more can be sent to them on WhatsApp. You can still add notes.</p>
            ) : (
              <>
                {canFreeReply ? (
                  <>
                    <p className="adm-msg info">You can reply in your own words for {timeLeft(leftMs)} more. After 24 hours from their last message, only an approved template can be sent.</p>
                    <form action={replyAction} className="adm-form" style={{ maxWidth: 'none' }}>
                      <input type="hidden" name="conversationId" value={c.id} />
                      <label>Reply <textarea name="body" rows={3} required /></label>
                      <div><button className="adm-btn">Send reply</button></div>
                    </form>
                  </>
                ) : (
                  <p className="adm-msg info">{c.lastInboundAt ? 'It’s more than 24 hours since their last message' : 'They haven’t messaged us yet'}, so only an approved template can be sent. When they reply, you can write freely for 24 hours.</p>
                )}
                <details open={!canFreeReply} style={{ marginTop: canFreeReply ? 16 : 0 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600, marginBottom: 12 }}>{canFreeReply ? 'Send a template instead' : 'Send a template'}</summary>
                  <form action={templateAction} className="adm-filters" style={{ marginBottom: 0 }}>
                    <input type="hidden" name="conversationId" value={c.id} />
                    <label>Template
                      <select name="template" required defaultValue="">
                        <option value="" disabled>Choose a template</option>
                        {Object.entries(TEMPLATES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </label>
                    <label>Customer name <input name="name" defaultValue={account?.name ?? c.name ?? ''} /></label>
                    <label>Order or quote number <small>If it’s about one</small><input name="number" defaultValue={recent[0]?.number ?? ''} /></label>
                    <button className="adm-btn">Send template</button>
                  </form>
                </details>
              </>
            )}
          </section>

          <section className="adm-card" style={{ marginTop: 16 }}>
            <form action={noteAction} className="adm-form" style={{ maxWidth: 'none' }}>
              <input type="hidden" name="conversationId" value={c.id} />
              <label>Note <small>Only staff see notes; the customer doesn’t.</small><textarea name="body" rows={2} required /></label>
              <div><button className="adm-btn ghost">Add note</button></div>
            </form>
          </section>
        </div>

        <div>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Customer</h2>
            {account ? (
              <>
                <p style={{ margin: '0 0 4px' }}><b>{account.name}</b> <span className="adm-sub">{account.code} · {account.type}</span></p>
                <div className="adm-sub">{[account.phone, account.email].filter(Boolean).join(' · ')}</div>
                {company && <p style={{ margin: '8px 0 0' }}>Buys for <a href={`/admin/accounts/${company.id}`}>{company.name}</a> <span className="adm-sub">{company.code}</span></p>}
                {account.status !== 'active' && <p style={{ margin: '8px 0 0' }}><span className="adm-pill warn">{account.status}</span></p>}
                {optedOut && <p style={{ margin: '8px 0 0' }}><span className="adm-pill bad">opted out of WhatsApp</span></p>}
                <h3 style={{ fontSize: 15, margin: '16px 0 8px' }}>Recent orders</h3>
                {recent.length ? (
                  <table className="adm-table">
                    <tbody>
                      {recent.map((o) => (
                        <tr key={o.id}>
                          <td><a href={`/admin/orders/${o.id}`}>{o.number}</a><div className="adm-sub">{fmtDate(o.createdAt)}</div></td>
                          <td className="adm-num">{money(o.totalCents)}<div className="adm-sub">{o.status === 'cancelled' ? 'cancelled' : o.paymentStatus.replace(/_/g, ' ')}</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="adm-muted" style={{ margin: 0 }}>No orders yet.</p>}
              </>
            ) : (
              <p className="adm-muted" style={{ margin: 0 }}>No customer account uses this number.</p>
            )}
          </section>

          {viewAll && (
            <section className="adm-card" style={{ marginTop: 16 }}>
              <h2 style={{ marginTop: 0 }}>Assign</h2>
              <form action={assignAction} className="adm-form">
                <input type="hidden" name="conversationId" value={c.id} />
                <label>Assigned to
                  <select name="assignedTo" defaultValue={c.assignedTo ?? ''}>
                    <option value="">Nobody</option>
                    {extra.team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <div><button className="adm-btn ghost">Save</button></div>
              </form>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
