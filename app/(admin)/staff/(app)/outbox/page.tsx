import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { listOutbox, OUTBOX_STATUSES } from '@/lib/outbox/admin';
import { fmtDate } from '../data';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';
import { pageOf } from '../inventory/queries';
import { retryFailedAction } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Outbox') };
}

const PILL: Record<string, string> = { pending: 'warn', processing: 'lim', sent: 'ok', dead: 'bad' };
type Params = { status?: string; topic?: string; page?: string; ok?: string; error?: string };

// Messages waiting, sent and failed (29 Nov test, M3). Owner only (settings.manage), like the other system pages.
export default async function OutboxPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = pageOf(sp.page);
  const { rows, hasMore, counts, topics } = await listOutbox(s.actor, { status: sp.status, topic: sp.topic, page });
  const here = (p: Record<string, string | number | undefined>) => withParams('/staff/outbox', { status: sp.status, topic: sp.topic, ...p });

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Outbox')}</h1>
        {!!counts.dead && (
          <form action={retryFailedAction}>
            <input type="hidden" name="topic" value={sp.status === 'dead' ? sp.topic ?? '' : ''} />
            <button className="adm-btn ghost">{tr('Send failed messages again')}</button>
          </form>
        )}
      </div>
      <p className="adm-muted">{tr('Emails, messages and accounting syncs waiting to go out, sent, or failed after every retry. The worker sends them; if “waiting” keeps growing, check that it is running.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <div className="adm-row" style={{ marginBottom: 16 }}>
        <a className={`adm-btn small ${sp.status ? 'ghost' : ''}`} href={withParams('/staff/outbox', { topic: sp.topic })}>{tr('All')}</a>
        {OUTBOX_STATUSES.map((k) => (
          <a key={k} className={`adm-btn small ${sp.status === k ? '' : 'ghost'}`} href={withParams('/staff/outbox', { status: k, topic: sp.topic })}>
            {statusLabel(tr, k)} · {(counts[k] ?? 0).toLocaleString('en-AU')}
          </a>
        ))}
      </div>
      <form className="adm-filters">
        {sp.status && <input type="hidden" name="status" value={sp.status} />}
        <select name="topic" defaultValue={sp.topic ?? ''} aria-label={tr('Kind')}>
          <option value="">{tr('Every kind')}</option>
          {topics.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Filter')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>#</th><th>{tr('Kind')}</th><th>{tr('To')}</th><th>{tr('Template')}</th><th>{tr('Status')}</th><th className="adm-num">{tr('Attempts')}</th><th>{tr('Last error')}</th><th>{tr('Created')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><a href={`/staff/outbox/${r.id}`}>{r.id}</a></td>
                <td><code>{r.topic}</code></td>
                <td className="adm-wrap">{r.to === 'Owner' ? tr('Owner') : r.to}</td>
                <td>{r.template ?? '—'}</td>
                <td><span className={`adm-pill ${PILL[r.status] ?? ''}`}>{statusLabel(tr, r.status)}</span></td>
                <td className="adm-num">{r.attempts} / {r.maxAttempts}</td>
                <td className="adm-wrap adm-sub">{r.lastError ? (r.lastError.length > 120 ? `${r.lastError.slice(0, 120)}…` : r.lastError) : ''}</td>
                <td>{fmtDate(r.createdAt, tr.lang)}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={8}>{tr('No messages match.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={hasMore} href={(n) => here({ page: n })} />
    </>
  );
}
