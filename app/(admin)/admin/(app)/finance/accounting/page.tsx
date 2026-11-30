import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { withOrg } from '@/lib/db/client';
import { connectorOverview } from '@/modules/finance/connectors';
import { accounts } from '@/modules/finance/journal';
import { xeroConfig } from '@/modules/finance/xero';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { connectorAction, connectXeroAction } from './actions';
import { fmtDay } from '../../data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Xero sync') };
}

const ACCOUNT_LABELS: Record<string, string> = { sales: 'Sales', tax: 'Tax collected', cash: 'Cash', bank: 'Bank', wallet: 'Mobile wallet', store_credit: 'Store credit', receivables: 'Accounts receivable', inventory: 'Inventory', grni: 'Goods received not invoiced', payables: 'Accounts payable', cogs: 'Cost of goods sold', fx: 'Exchange differences', cash_over_short: 'Cash over and short' };
const STATUS: Record<string, string> = { queued: 'Waiting to send', sent: 'Sent', failed: 'Failed' };
const when = (d: Date | null) => (d ? d.toLocaleString('en-GB', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; // minus before the $ (29 Nov test, R2-L6)

export default async function AccountingSyncPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'accounting.sync')) return <NotAllowed />;
  const [{ connector: c, log, counts }, codes] = await Promise.all([connectorOverview(s.actor), withOrg(accounts, s.actor.organisationId)]);
  const owner = can(s.actor, 'settings.manage');
  const configured = !!xeroConfig();
  const connected = c?.status === 'connected';
  const tr = await staffTr();

  return (
    <>
      <h1>{tr('Xero sync')}</h1>
      <p className="adm-muted" style={{ maxWidth: '72ch' }}>
        {tr('Sends the accounting journal to Xero as manual journals: till takings per shop and day, cost of goods per month, goods received, supplier bills and payments, customer invoices and receipts. The same entries as the')} <a href="/admin/finance/export">{tr('CSV export')}</a>{tr(', in US dollars, on the account codes below')}{owner ? <> ({tr('change them in')} <a href="/admin/settings">{tr('Settings')}</a>)</> : ` (${tr('the Owner changes them in Settings')})`}{tr('; those codes must exist in Xero. An entry that changes later is sent again and replaces the one in Xero.')}
      </p>
      <Flash {...await searchParams} />

      <section className="adm-card" style={{ maxWidth: 720 }}>
        <div className="adm-between">
          <div>
            <h2 style={{ margin: 0 }}>{connected ? tr('Connected to {name}', { name: c.tenantName ?? '' }) : c?.status === 'error' ? tr('Needs connecting again') : tr('Not connected')}</h2>
            <div className="adm-sub">
              {connected ? `${tr('Last sent {when}', { when: when(c.lastSyncAt) })} · ${c.autoSync ? tr('sends yesterday’s entries every night') : tr('sends only when you press Send now')}` : c?.lastError != null ? tr.msg(c.lastError) : tr('Connect once; after that the worker sends new and changed entries.')}
            </div>
          </div>
          {owner && configured && !connected && <form action={connectXeroAction}><button className="adm-btn">{tr('Connect to Xero')}</button></form>}
        </div>
        {!configured && <p className="adm-neg" style={{ marginBottom: 0 }}>{tr('Xero isn’t set up on the server yet: add XERO_CLIENT_ID, XERO_CLIENT_SECRET and XERO_REDIRECT_URI from the app made at developer.xero.com.')}</p>}
        {connected && c.lastError && <p className="adm-neg" style={{ marginBottom: 0 }}>{tr('Last problem: {error}', { error: tr.msg(c.lastError) })}</p>}

        {c && owner && (
          <form action={connectorAction} className="adm-form" style={{ marginTop: 16 }}>
            <label>
              {tr('First day to send')}
              <small>{tr('Nothing before this day is sent. Set it to the day after the last period entered in Xero by hand.')}</small>
              <input type="date" name="syncFrom" defaultValue={c.syncFrom ?? ''} required />
            </label>
            <label className="adm-check">
              <input type="checkbox" name="autoSync" defaultChecked={c.autoSync} />
              {tr('Send every night')}
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="adm-btn ghost">{tr('Save')}</button>
              {connected && <button className="adm-btn ghost" name="step" value="disconnect">{tr('Disconnect')}</button>}
            </div>
          </form>
        )}
      </section>

      {c && (
        <>
          <div className="adm-between" style={{ marginTop: 32 }}>
            <h2 style={{ margin: 0 }}>{tr('Sync log')}</h2>
            <div style={{ display: 'flex', gap: 8 }}>
              {connected && !!counts.failed && <form action={connectorAction}><button className="adm-btn ghost" name="step" value="retry">{tr('Retry {n} failed', { n: counts.failed })}</button></form>}
              {connected && <form action={connectorAction}><button className="adm-btn" name="step" value="sync">{tr('Send now')}</button></form>}
            </div>
          </div>
          {/* Retries only happen while connected (29 Nov test) */}
          <p className="adm-muted">{connected
            ? tr('{sent} sent · {queued} waiting · {failed} failed. Waiting entries are retried automatically, with longer gaps each time.', { sent: counts.sent ?? 0, queued: counts.queued ?? 0, failed: counts.failed ?? 0 })
            : tr('{sent} sent · {queued} waiting · {failed} failed. Nothing is sent until Xero is connected again.', { sent: counts.sent ?? 0, queued: counts.queued ?? 0, failed: counts.failed ?? 0 })}</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Entry')}</th><th>{tr('Date')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Status')}</th><th className="adm-num">{tr('Attempts')}</th><th>{tr('Updated')}</th></tr></thead>
              <tbody>
                {log.map((l) => (
                  <tr key={l.id}>
                    <td>{l.reference.split(':').slice(1).join(':')}<div className="adm-sub">{statusLabel(tr, l.journal)}</div></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(l.day, tr.lang)}</td>
                    <td className="adm-num">{money(l.debitCents)}</td>
                    <td><span className={`adm-pill${l.status === 'failed' ? ' bad' : l.status === 'sent' ? ' ok' : ''}`}>{tr.msg(STATUS[l.status] ?? l.status)}</span>{l.lastError && <div className="adm-sub">{tr.msg(l.lastError)}</div>}</td>
                    <td className="adm-num">{l.attempts}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(l.updatedAt)}</td>
                  </tr>
                ))}
                {!log.length && <EmptyRows cols={6}>{tr('Nothing sent yet.')}</EmptyRows>}
              </tbody>
            </table>
          </div>
        </>
      )}
      <section className="adm-section" style={{ maxWidth: 720 }}>
        <h2 className="adm-section-label">{tr('Account codes')}</h2>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Used for')}</th><th>{tr('Code')}</th></tr></thead>
            <tbody>{Object.entries(codes).map(([k, v]) => <tr key={k}><td>{tr.msg(ACCOUNT_LABELS[k] ?? k)}</td><td>{v}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}
