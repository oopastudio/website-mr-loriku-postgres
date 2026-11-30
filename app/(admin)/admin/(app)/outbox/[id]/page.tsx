import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffTr } from '@/lib/i18n/server';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { getOutboxMessage } from '@/lib/outbox/admin';
import { fmtDate } from '../../data';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { statusLabel } from '../../labels';
import { retryMessageAction } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Outbox message') };
}

const PILL: Record<string, string> = { pending: 'warn', processing: 'lim', sent: 'ok', dead: 'bad' };

// One outbox message with its payload; codes, tokens and private links are masked (29 Nov test, M3).
export default async function OutboxMessagePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const m = await getOutboxMessage(s.actor, id);
  if (!m) notFound();

  return (
    <>
      <p><a className="adm-back" href="/admin/outbox">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{tr('Message {n}', { n: m.id })}</h1>
          <div className="adm-sub"><code>{m.topic}</code>{m.template ? ` · ${m.template}` : ''}</div>
        </div>
        <div className="adm-row">
          <span className={`adm-pill ${PILL[m.status] ?? ''}`}>{statusLabel(tr, m.status)}</span>
          {m.status === 'dead' && (
            <form action={retryMessageAction}>
              <input type="hidden" name="id" value={m.id} />
              <button className="adm-btn">{tr('Send again')}</button>
            </form>
          )}
        </div>
      </div>
      <Flash {...await searchParams} />
      <div className="adm-card" style={{ marginBottom: 24 }}>
        <dl className="adm-grid" style={{ margin: 0 }}>
          <div><dt className="adm-sub">{tr('To')}</dt><dd style={{ margin: 0 }}>{m.to === 'Owner' ? tr('Owner') : m.to}</dd></div>
          <div><dt className="adm-sub">{tr('Attempts')}</dt><dd style={{ margin: 0 }}>{m.attempts} / {m.maxAttempts}</dd></div>
          <div><dt className="adm-sub">{tr('Created')}</dt><dd style={{ margin: 0 }}>{fmtDate(m.createdAt, tr.lang)}</dd></div>
          <div><dt className="adm-sub">{m.status === 'pending' ? tr('Next try') : tr('Finished')}</dt><dd style={{ margin: 0 }}>{fmtDate(m.status === 'pending' ? m.runAfter : m.processedAt, tr.lang)}</dd></div>
        </dl>
        {m.lastError && <p className="adm-msg bad" style={{ marginBottom: 0 }}>{tr('Last error: {error}', { error: m.lastError })}</p>}
      </div>
      <h2>{tr('Contents')}</h2>
      <p className="adm-sub">{tr('Codes, tokens and private links are hidden.')}</p>
      <pre className="adm-card" style={{ overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13 }}>{JSON.stringify(m.payload, null, 2)}</pre>
    </>
  );
}
