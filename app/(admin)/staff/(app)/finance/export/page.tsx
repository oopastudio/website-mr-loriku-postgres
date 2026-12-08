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
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Accounting export') };
}
const isDay = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);
const JOURNALS: Record<string, string> = { till: 'Till takings', cogs: 'Cost of goods sold', receipt: 'Goods received', landed: 'Landed cost adjustments', rts: 'Returns to supplier', return: 'Customer returns', bill: 'Supplier bills and credits', supplier_payment: 'Supplier payments', invoice: 'Customer invoices', credit_note: 'Customer credit notes', customer_receipt: 'Money received on account' };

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
  const href = (extra: Record<string, string> = {}) => `/staff/finance/export/journal?${new URLSearchParams({ from, to, ...extra })}`;
  const approved = approval && ['approved', 'approved_with_changes'].includes(approval.status);
  const tr = await staffTr();

  return (
    <>
      <h1>{tr('Accounting export')}</h1>
      <p className="adm-muted">{tr('Journal lines in US dollars for the accounting software, mapped to the account codes in Settings. Every entry balances. Exports are logged.')}</p>
      {/* Why the till sales here differ from Reports › Daily sales (QA loop 2026-12-03, L1 F-8) */}
      <p className="adm-sub">{tr('Till sales here include delivery fees and leave out sales on account, which come in through their invoices. Reports › Daily sales does the opposite, so the two can differ.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <label>{tr('From')} <input type="date" name="from" defaultValue={from} max={today} /></label>
        <label>{tr('To')} <input type="date" name="to" defaultValue={to} max={today} /></label>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Journal')}</th><th className="adm-num">{tr('Entries')}</th><th className="adm-num">{tr('Debits')}</th><th className="adm-num">{tr('Credits')}</th></tr></thead>
          <tbody>
            {[...byJournal].map(([k, j]) => <tr key={k}><td>{tr.msg(JOURNALS[k] ?? k.replace(/_/g, ' '))}</td><td className="adm-num">{j.entries.size}</td><td className="adm-num">{money(j.debit)}</td><td className="adm-num">{money(j.credit)}</td></tr>)}
            {!lines.length && <EmptyRows cols={4}>{tr('Nothing to export in this range.')}</EmptyRows>}
          </tbody>
          {lines.length > 0 && <tfoot><tr><td><b>{tr('{n} lines', { n: lines.length.toLocaleString() })}</b></td><td /><td className="adm-num"><b>{money(debit)}</b></td><td className="adm-num"><b>{money(credit)}</b></td></tr></tfoot>}
        </table>
      </div>
      {debit !== credit && <p className="adm-msg bad">{tr('Debits and credits differ by {amount}. Don’t import this; tell the developer.', { amount: money(debit - credit) })}</p>}

      {lines.length > 0 && (!check.needsApproval ? (
        <p style={{ marginTop: 16 }}><a className="adm-btn" href={href()}>{tr('Download CSV')}</a></p>
      ) : approved ? (
        <p className="adm-msg ok" style={{ marginTop: 16 }}>{tr('Approved ({number}). The download can be used once.', { number: approval.number })} <a className="adm-btn small" href={href({ approval: String(approval.id) })}>{tr('Download CSV')}</a></p>
      ) : approval ? (
        <p className="adm-msg info" style={{ marginTop: 16 }}>{tr('Waiting for approval ({number}). Come back here once it’s approved.', { number: approval.number })}</p>
      ) : (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <p style={{ marginTop: 0 }}>{tr('This export has {n} lines, above the {limit} you can export without approval.', { n: lines.length.toLocaleString(), limit: check.limit.toLocaleString() })}</p>
          <form action={requestExportAction} className="adm-filters">
            <input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} /><input type="hidden" name="rows" value={lines.length} />
            <label>{tr('Reason')} <select name="reason">{REASONS.export.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
            <label className="grow">{tr('Note')} <input name="note" /></label>
            <button className="adm-btn">{tr('Ask for approval')}</button>
          </form>
        </section>
      ))}
    </>
  );
}
