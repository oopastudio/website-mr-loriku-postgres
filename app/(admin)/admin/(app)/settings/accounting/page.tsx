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

export const metadata: Metadata = { title: 'Xero sync' };

const ACCOUNT_LABELS: Record<string, string> = { sales: 'Sales', tax: 'Tax collected', cash: 'Cash', bank: 'Bank', wallet: 'Mobile wallet', store_credit: 'Store credit', receivables: 'Accounts receivable', inventory: 'Inventory', grni: 'Goods received not invoiced', payables: 'Accounts payable', cogs: 'Cost of goods sold', fx: 'Exchange differences', cash_over_short: 'Cash over and short' };
const STATUS: Record<string, string> = { queued: 'Waiting to send', sent: 'Sent', failed: 'Failed' };
const when = (d: Date | null) => (d ? d.toLocaleString('en-GB', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const money = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function AccountingSyncPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'accounting.sync')) return <NotAllowed />;
  const [{ connector: c, log, counts }, codes] = await Promise.all([connectorOverview(s.actor), withOrg(accounts, s.actor.organisationId)]);
  const owner = can(s.actor, 'settings.manage');
  const configured = !!xeroConfig();
  const connected = c?.status === 'connected';

  return (
    <>
      <h1>Xero sync</h1>
      <p className="adm-muted" style={{ maxWidth: '72ch' }}>
        Sends the accounting journal to Xero as manual journals: till takings per shop and day, cost of goods per month, goods received, supplier bills and payments, customer invoices and receipts. The same entries as the <a href="/admin/finance/export">CSV export</a>, in US dollars, on the account codes below{owner ? <> (change them in <a href="/admin/settings">Settings</a>)</> : ' (the Owner changes them in Settings)'}; those codes must exist in Xero. An entry that changes later is sent again and replaces the one in Xero.
      </p>
      <Flash {...await searchParams} />

      <section className="adm-card" style={{ maxWidth: 720 }}>
        <div className="adm-between">
          <div>
            <h2 style={{ margin: 0 }}>{connected ? `Connected to ${c.tenantName}` : c?.status === 'error' ? 'Needs connecting again' : 'Not connected'}</h2>
            <div className="adm-sub">
              {connected ? `Last sent ${when(c.lastSyncAt)}${c.autoSync ? ' · sends yesterday’s entries every night' : ' · sends only when you press Send now'}` : c?.lastError ?? 'Connect once; after that the worker sends new and changed entries.'}
            </div>
          </div>
          {owner && configured && !connected && <form action={connectXeroAction}><button className="adm-btn">Connect to Xero</button></form>}
        </div>
        {!configured && <p className="adm-neg" style={{ marginBottom: 0 }}>Xero isn’t set up on the server yet: add XERO_CLIENT_ID, XERO_CLIENT_SECRET and XERO_REDIRECT_URI from the app made at developer.xero.com.</p>}
        {connected && c.lastError && <p className="adm-neg" style={{ marginBottom: 0 }}>Last problem: {c.lastError}</p>}

        {c && owner && (
          <form action={connectorAction} className="adm-form" style={{ marginTop: 16 }}>
            <label>
              First day to send
              <small>Nothing before this day is sent. Set it to the day after the last period entered in Xero by hand.</small>
              <input type="date" name="syncFrom" defaultValue={c.syncFrom ?? ''} required />
            </label>
            <label className="adm-check">
              <input type="checkbox" name="autoSync" defaultChecked={c.autoSync} />
              Send every night
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="adm-btn ghost">Save</button>
              {connected && <button className="adm-btn ghost" name="step" value="disconnect">Disconnect</button>}
            </div>
          </form>
        )}
      </section>

      {c && (
        <>
          <div className="adm-between" style={{ marginTop: 32 }}>
            <h2 style={{ margin: 0 }}>Sync log</h2>
            <div style={{ display: 'flex', gap: 8 }}>
              {!!counts.failed && <form action={connectorAction}><button className="adm-btn ghost" name="step" value="retry">Retry {counts.failed} failed</button></form>}
              {connected && <form action={connectorAction}><button className="adm-btn" name="step" value="sync">Send now</button></form>}
            </div>
          </div>
          <p className="adm-muted">{counts.sent ?? 0} sent · {counts.queued ?? 0} waiting · {counts.failed ?? 0} failed. Waiting entries are retried automatically, with longer gaps each time.</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Entry</th><th>Date</th><th className="adm-num">Amount</th><th>Status</th><th className="adm-num">Attempts</th><th>Updated</th></tr></thead>
              <tbody>
                {log.map((l) => (
                  <tr key={l.id}>
                    <td>{l.reference.split(':').slice(1).join(':')}<div className="adm-sub">{l.journal.replace('_', ' ')}</div></td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(l.day)}</td>
                    <td className="adm-num">{money(l.debitCents)}</td>
                    <td><span className={`adm-pill${l.status === 'failed' ? ' bad' : l.status === 'sent' ? ' ok' : ''}`}>{STATUS[l.status] ?? l.status}</span>{l.lastError && <div className="adm-sub">{l.lastError}</div>}</td>
                    <td className="adm-num">{l.attempts}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{when(l.updatedAt)}</td>
                  </tr>
                ))}
                {!log.length && <tr><td colSpan={6} className="adm-muted">Nothing sent yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      <section className="adm-section" style={{ maxWidth: 720 }}>
        <h2 className="adm-section-label">Account codes</h2>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Used for</th><th>Code</th></tr></thead>
            <tbody>{Object.entries(codes).map(([k, v]) => <tr key={k}><td>{ACCOUNT_LABELS[k] ?? k}</td><td>{v}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </>
  );
}
