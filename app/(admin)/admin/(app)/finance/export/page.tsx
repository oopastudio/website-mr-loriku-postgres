import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { REASONS } from '@/modules/approvals/service';
import { exportApproval, exportCheck } from '@/modules/finance/exports';
import { journal } from '@/modules/finance/journal';
import { addDays, diliDay } from '@/modules/platform/fx';
import { requestExportAction } from '../actions';
import { money } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';

export const metadata: Metadata = { title: 'Accounting export' };
const isDay = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
const JOURNALS: Record<string, string> = { till: 'Till takings', cogs: 'Cost of goods sold', receipt: 'Goods received', landed: 'Landed cost adjustments', rts: 'Returns to supplier', bill: 'Supplier bills and credits', supplier_payment: 'Supplier payments', invoice: 'Customer invoices', credit_note: 'Customer credit notes', customer_receipt: 'Money received on account' };

export default async function ExportPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'data.export')) return <NotAllowed />;
  const sp = await searchParams;
  const today = diliDay();
  const lastMonthEnd = addDays(`${today.slice(0, 8)}01`, -1);
  const from = isDay(sp.from) ? sp.from! : `${lastMonthEnd.slice(0, 8)}01`;
  const to = isDay(sp.to) ? sp.to! : lastMonthEnd;
  const refId = `journal:${from}:${to}`;
  const { lines, check, approval } = await withOrg(async (tx) => {
    const lines = from <= to ? await journal(tx, from, to) : [];
    return { lines, check: await exportCheck(tx, s.actor, lines.length), approval: await exportApproval(tx, s.actor, refId) };
  }, s.actor.organisationId);
  const byJournal = new Map<string, { entries: Set<string>; debit: number; credit: number }>();
  for (const l of lines) {
    const j = byJournal.get(l.journal) ?? { entries: new Set(), debit: 0, credit: 0 };
    j.entries.add(`${l.date}${l.reference}`); j.debit += l.debit; j.credit += l.credit;
    byJournal.set(l.journal, j);
  }
  const debit = lines.reduce((n, l) => n + l.debit, 0), credit = lines.reduce((n, l) => n + l.credit, 0);
  const href = (extra: Record<string, string> = {}) => `/admin/finance/export/journal?${new URLSearchParams({ from, to, ...extra })}`;
  const approved = approval && ['approved', 'approved_with_changes'].includes(approval.status);

  return (
    <>
      <h1>Accounting export</h1>
      <p className="adm-muted">Journal lines in US dollars for the accounting software, mapped to the account codes in Settings. Every entry balances. Exports are logged.</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <label>From <input type="date" name="from" defaultValue={from} max={today} /></label>
        <label>To <input type="date" name="to" defaultValue={to} max={today} /></label>
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Journal</th><th className="adm-num">Entries</th><th className="adm-num">Debits</th><th className="adm-num">Credits</th></tr></thead>
          <tbody>
            {[...byJournal].map(([k, j]) => <tr key={k}><td>{JOURNALS[k] ?? k.replace(/_/g, ' ')}</td><td className="adm-num">{j.entries.size}</td><td className="adm-num">{money(j.debit)}</td><td className="adm-num">{money(j.credit)}</td></tr>)}
            {!lines.length && <tr><td colSpan={4} className="adm-muted">Nothing to export in this range.</td></tr>}
          </tbody>
          {lines.length > 0 && <tfoot><tr><td><b>{lines.length.toLocaleString()} lines</b></td><td /><td className="adm-num"><b>{money(debit)}</b></td><td className="adm-num"><b>{money(credit)}</b></td></tr></tfoot>}
        </table>
      </div>
      {debit !== credit && <p className="adm-msg bad">Debits and credits differ by {money(debit - credit)}. Don’t import this; tell the developer.</p>}

      {lines.length > 0 && (!check.needsApproval ? (
        <p style={{ marginTop: 16 }}><a className="adm-btn" href={href()}>Download CSV</a></p>
      ) : approved ? (
        <p className="adm-msg ok" style={{ marginTop: 16 }}>Approved ({approval.number}). The download can be used once. <a className="adm-btn small" href={href({ approval: String(approval.id) })}>Download CSV</a></p>
      ) : approval ? (
        <p className="adm-msg info" style={{ marginTop: 16 }}>Waiting for approval ({approval.number}). Come back here once it’s approved.</p>
      ) : (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <p style={{ marginTop: 0 }}>This export has {lines.length.toLocaleString()} lines, above the {check.limit.toLocaleString()} you can export without approval.</p>
          <form action={requestExportAction} className="adm-filters">
            <input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} /><input type="hidden" name="rows" value={lines.length} />
            <label>Reason <select name="reason">{REASONS.export.map((r) => <option key={r}>{r}</option>)}</select></label>
            <label className="grow">Note <input name="note" /></label>
            <button className="adm-btn">Ask for approval</button>
          </form>
        </section>
      ))}
    </>
  );
}
