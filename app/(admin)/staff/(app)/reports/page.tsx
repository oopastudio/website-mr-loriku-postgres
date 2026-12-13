import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { agedReceivables } from '@/modules/customers/service';
import { agedPayables, BUCKETS, purchasesBySupplier } from '@/modules/purchasing/payables';
import { ownShift, paymentsByTender, salesByDay, salesByProduct, stockValue } from '@/modules/reporting/service';
import { profitByCategory } from '@/modules/reporting/summaries';
import { NotAllowed } from '../NotAllowed';
import { withParams } from '../Pager';
import { fmtDay, listLocations } from '../data';
import { decide } from '@/lib/permissions';
import { REASONS as APPROVAL_REASONS } from '@/modules/approvals/service';
import { exportApproval } from '@/modules/finance/exports';
import { Flash } from '../Flash';
import { requestReportExportAction } from './actions';
import { canExport, REPORTS, reportAccess, reportExportRef, seesCost, type ReportKey } from './access';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Reports') };
}
const money = (c: number | string) => `${Number(c) < 0 ? '−' : ''}$${(Math.abs(Number(c)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };
const minor = (c: number | string, cur: string) => (cur === 'USD' ? money(c) : `${(Number(c) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`);
// An exchange's difference is its own method; it showed as the raw key (QA loop 2026-12-03, TF2-13)
const TENDER: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', wallet: 'Mobile wallet', store_credit: 'Store credit', exchange: 'Exchange' };

type Params = { r?: string; from?: string; to?: string; location?: string; needs?: string; ok?: string; error?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requireStaff();
  const access = reportAccess(s.actor);
  if (!access.keys.length) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const key = (access.keys.includes(sp.r as ReportKey) ? sp.r : access.keys[0]) as ReportKey;
  if (key === 'day') redirect('/staff/reports/day');
  const t = today();
  const monthStart = `${t.slice(0, 8)}01`;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? '') ? sp.from! : monthStart;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? '') ? sp.to! : t;
  const locations = await listLocations(s.actor.organisationId);
  const locationId = Number(sp.location) || null;
  const range = { from, to, locationId, staffId: access.ownOnly ? s.staff.id : null };
  const orgId = s.actor.organisationId;
  const params = { r: key, from, to, location: sp.location };
  const cost = seesCost(s.actor);
  // Above the Accountant's row limit the export goes through an approval for this report and range (29 Nov test, M13)
  const exportRef = reportExportRef(key, range);
  const exportState = decide(s.actor, 'data.export').outcome === 'limited' ? { approval: await withOrg((tx) => exportApproval(tx, s.actor, exportRef), orgId) } : null;

  const body = await withOrg(async (tx) => {
    // A Cashier sees their own shift: the sales in the cash session of their latest sale, whatever the dates
    if (access.ownOnly) Object.assign(range, { shiftId: await ownShift(tx, s.staff.id), from: '2000-01-01', to: t });
    if (key === 'sales') {
      const rows = await salesByDay(tx, range);
      const sum = rows.reduce((a, r) => ({ orders: a.orders + r.orders, gross: a.gross + r.gross, discounts: a.discounts + r.discounts, net: a.net + r.net, tax: a.tax + r.tax, total: a.total + r.total, cost: a.cost + r.cost, profit: a.profit + r.profit, uncovered: a.uncovered + r.uncovered }), { orders: 0, gross: 0, discounts: 0, net: 0, tax: 0, total: 0, cost: 0, profit: 0, uncovered: 0 });
      const cells = (r: typeof sum) => [r.orders.toLocaleString(), money(r.gross), money(-r.discounts), money(r.net), money(r.tax), money(r.total), ...(cost ? [money(r.profit), money(r.uncovered)] : [])];
      return (
        <>
          {access.ownOnly && <p className="adm-msg info">{tr('Your own sales in your latest shift.')}</p>}
          <table className="adm-table">
            <thead><tr><th>{tr('Day')}</th><th className="adm-num">{tr('Sales')}</th><th className="adm-num">{tr('Gross')}</th><th className="adm-num">{tr('Discounts')}</th><th className="adm-num">{tr('Net')}</th><th className="adm-num">{tr('Tax')}</th><th className="adm-num">{tr('Total')}</th>{cost && <><th className="adm-num">{tr('Gross profit')}</th><th className="adm-num">{tr('Net without cost')}</th></>}</tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.day}><td>{fmtDay(r.day)}</td>{cells(r).map((c, i) => <td key={i} className="adm-num">{c}</td>)}</tr>)}
              {!rows.length && <tr><td colSpan={cost ? 9 : 7} className="adm-muted">{tr('No sales in this range.')}</td></tr>}
              {rows.length > 1 && <tr><td><b>{tr('Total')}</b></td>{cells(sum).map((c, i) => <td key={i} className="adm-num"><b>{c}</b></td>)}</tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>{cost && `${tr('Gross profit counts only lines with a recorded cost; “net without cost” is the sales it can’t cover yet (items received before purchasing started have none).')} `}{tr('Voided and training sales are left out.')} {tr('Delivery fees aren’t in these figures, and sales on account count here on the day they are made. The journal export adds delivery fees and leaves sales on account to their invoices, so its till sales can differ from this report.')}</p>
        </>
      );
    }
    if (key === 'tenders') {
      const rows = await paymentsByTender(tx, range);
      // The total is money actually taken: captured payments less refunds. Transfers still awaiting proof, and
      // ones cancelled before they arrived, are listed but not added in (QA loop 2026-12-03, L1 F-9)
      const taken = (r: { status: string; amount: number }) => r.status === 'captured' || (r.status === 'refunded' && Number(r.amount) < 0);
      const neverReceived = (r: { status: string; amount: number }) => r.status === 'refunded' && Number(r.amount) > 0;
      const awaiting = rows.filter((r) => r.status === 'awaiting').reduce((n, r) => n + Number(r.amount), 0);
      // Words, not the stored status; a negative "captured" payment is a back-office return's refund, so it doesn't
      // read as a second "Cash captured" row (QA loop 2026-12-03, TF3-8)
      const statusWords = (r: { status: string; amount: number }) => (r.status === 'captured' ? (Number(r.amount) < 0 ? tr('Refunded on a return') : tr('Received'))
        : r.status === 'awaiting' ? tr('Awaiting transfer') : r.status === 'refunded' ? tr('Refunded on a void or cancellation') : tr.msg(r.status));
      return (
        <>
        <table className="adm-table">
          <thead><tr><th>{tr('Payment method')}</th><th>{tr('Status')}</th><th className="adm-num">{tr('Payments')}</th><th className="adm-num">{tr('Amount')}</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={`${r.method}${r.status}${Number(r.amount) > 0}`}><td>{TENDER[r.method] ? tr.msg(TENDER[r.method]) : r.method}</td><td>{neverReceived(r) ? tr('Cancelled, never received') : statusWords(r)}</td><td className="adm-num">{r.count}</td><td className={`adm-num${taken(r) ? '' : ' adm-muted'}`}>{money(r.amount)}</td></tr>)}
            {!rows.length && <EmptyRows cols={4}>{tr('No payments in this range.')}</EmptyRows>}
            {rows.length > 0 && <tr><td colSpan={3}><b>{tr('Money taken')}</b></td><td className="adm-num"><b>{money(rows.filter(taken).reduce((n, r) => n + Number(r.amount), 0))}</b></td></tr>}
            {awaiting > 0 && <tr><td colSpan={3}>{tr('Still awaiting (not in the total)')}</td><td className="adm-num adm-muted">{money(awaiting)}</td></tr>}
          </tbody>
        </table>
        <p className="adm-sub" style={{ padding: '0 12px' }}>{tr('Money taken counts captured payments less refunds. Transfers still awaiting proof, and ones cancelled before they arrived, are shown greyed and left out.')}</p>
        </>
      );
    }
    if (key === 'products') {
      const rows = await salesByProduct(tx, range);
      return (
        <table className="adm-table">
          <thead><tr><th>{tr('Item')}</th><th>{tr('SKU')}</th><th className="adm-num">{tr('Units')}</th><th className="adm-num">{tr('Net sales')}</th>{cost && <th className="adm-num">{tr('Cost')}</th>}</tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i}><td>{r.title}</td><td><code>{r.sku}</code></td><td className="adm-num">{r.qty}</td><td className="adm-num">{money(r.net)}</td>{cost && <td className="adm-num">{Number(r.cost) ? money(r.cost) : '—'}</td>}</tr>)}
            {!rows.length && <EmptyRows cols={5}>{tr('No sales in this range.')}</EmptyRows>}
          </tbody>
        </table>
      );
    }
    if (key === 'profit') {
      const rows = await profitByCategory(tx, range);
      const t = rows.reduce((a, r) => ({ net: a.net + r.net, cost: a.cost + r.cost, adjustments: a.adjustments + r.adjustments, profit: a.profit + r.profit, uncovered: a.uncovered + r.uncovered }), { net: 0, cost: 0, adjustments: 0, profit: 0, uncovered: 0 });
      const margin = (p: number, net: number, unc: number) => (net - unc > 0 ? `${((p / (net - unc)) * 100).toFixed(1)}%` : '—');
      return (
        <>
          <table className="adm-table">
            <thead><tr><th>{tr('Category')}</th><th className="adm-num">{tr('Units')}</th><th className="adm-num">{tr('Net sales')}</th><th className="adm-num">{tr('Cost of goods')}</th><th className="adm-num">{tr('Landed adjustments')}</th><th className="adm-num">{tr('Gross profit')}</th><th className="adm-num">{tr('Margin')}</th><th className="adm-num">{tr('Net without cost')}</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.category}><td>{r.category}</td><td className="adm-num">{r.units}</td><td className="adm-num">{money(r.net)}</td><td className="adm-num">{money(r.cost)}</td><td className="adm-num">{r.adjustments ? money(r.adjustments) : ''}</td><td className="adm-num">{money(r.profit)}</td><td className="adm-num">{r.margin == null ? '—' : `${(r.margin * 100).toFixed(1)}%`}</td><td className="adm-num">{r.uncovered ? money(r.uncovered) : ''}</td></tr>)}
              {!rows.length && <EmptyRows cols={8}>{tr('No sales in this range.')}</EmptyRows>}
              {rows.length > 1 && <tr><td><b>{tr('Total')}</b></td><td /><td className="adm-num"><b>{money(t.net)}</b></td><td className="adm-num"><b>{money(t.cost)}</b></td><td className="adm-num"><b>{money(t.adjustments)}</b></td><td className="adm-num"><b>{money(t.profit)}</b></td><td className="adm-num"><b>{margin(t.profit, t.net, t.uncovered)}</b></td><td className="adm-num"><b>{money(t.uncovered)}</b></td></tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>{tr('From the sales summaries (refreshed every 15 minutes). Margin is on sales that have a cost; “net without cost” is left out of it. Landed adjustments are freight or duty added after the units were sold.')}</p>
        </>
      );
    }
    if (key === 'purchases') {
      const rows = await purchasesBySupplier(tx, from, to);
      return (
        <table className="adm-table">
          <thead><tr><th>{tr('Supplier')}</th><th>{tr('Currency')}</th><th className="adm-num">{tr('Orders')}</th><th className="adm-num">{tr('Goods received')}</th><th className="adm-num">{tr('Landed cost (USD)')}</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={`${r.code}${r.currency}`}><td>{r.name}<div className="adm-sub">{r.code}</div></td><td>{r.currency}</td><td className="adm-num">{r.orders}</td><td className="adm-num">{minor(r.amount, r.currency)}</td><td className="adm-num">{money(r.landed_usd)}</td></tr>)}
            {!rows.length && <EmptyRows cols={5}>{tr('Nothing received in this range.')}</EmptyRows>}
            {rows.length > 1 && <tr><td colSpan={4}><b>{tr('Total')}</b></td><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.landed_usd), 0))}</b></td></tr>}
          </tbody>
        </table>
      );
    }
    if (key === 'payables' || key === 'receivables') {
      const rows = key === 'payables'
        ? (await agedPayables(tx, to)).map((r) => ({ name: r.supplier, currency: r.currency, b: r, total: r.total, extra: money(r.usd) }))
        : (await agedReceivables(tx, to)).map((r) => ({ name: r.company, currency: 'USD', b: r, total: r.total - r.unallocated, extra: r.unallocated ? money(-r.unallocated) : '' }));
      return (
        <>
          <table className="adm-table">
            <thead><tr><th>{key === 'payables' ? tr('Supplier') : tr('Account')}</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{tr.msg(BUCKET_LABEL[b])}</th>)}<th className="adm-num">{key === 'payables' ? tr('USD (costed)') : tr('Unapplied credit')}</th><th className="adm-num">{tr('Total')}</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={`${r.name}${r.currency}`}><td>{r.name}{r.currency !== 'USD' && <div className="adm-sub">{r.currency}</div>}</td>{BUCKETS.map((b) => <td key={b} className="adm-num">{r.b[b] ? minor(r.b[b], r.currency) : ''}</td>)}<td className="adm-num">{r.extra}</td><td className="adm-num"><b>{minor(r.total, r.currency)}</b></td></tr>)}
              {!rows.length && <EmptyRows cols={8}>{tr('Nothing outstanding.')}</EmptyRows>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>{tr('As of {date}, by days past the due date.', { date: to })}</p>
        </>
      );
    }
    const rows = await stockValue(tx, locationId);
    return (
      <>
        <table className="adm-table">
          <thead><tr><th>{tr('Category')}</th><th className="adm-num">{tr('Units on hand')}</th>{cost && <><th className="adm-num">{tr('Value at average cost')}</th><th className="adm-num">{tr('Items with no cost yet')}</th></>}</tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.path}><td>{r.category}</td><td className="adm-num">{Number(r.units).toLocaleString()}</td>{cost && <><td className="adm-num">{money(r.value)}</td><td className="adm-num">{r.uncosted || ''}</td></>}</tr>)}
            {!rows.length && <tr><td colSpan={cost ? 4 : 2} className="adm-muted">{tr('No stock recorded.')}</td></tr>}
            {rows.length > 0 && <tr><td><b>{tr('Total')}</b></td><td className="adm-num"><b>{rows.reduce((n, r) => n + Number(r.units), 0).toLocaleString()}</b></td>{cost && <><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.value), 0))}</b></td><td /></>}</tr>}
          </tbody>
        </table>
        <p className="adm-sub" style={{ padding: '0 12px' }}>{tr('As of now; units are checked against the stock ledger.')}{cost && ` ${tr('Costs come from purchase receipts and opening stock.')}`}</p>
      </>
    );
  }, orgId);

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Reports')}</h1>
        <div>
          {/* Newsletter sign-ups, kept until Mailchimp is connected (pre-production test 13 Dec 2026, finding 15) */}
          {decide(s.actor, 'customer.export').outcome !== 'deny' && <a className="adm-btn ghost" href="/staff/newsletter/export">{tr('Newsletter sign-ups (CSV)')}</a>}{' '}
          {canExport(s.actor) && <a className="adm-btn ghost" href={withParams('/staff/reports/export', params)}>{tr('Export CSV')}</a>}
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {exportState && (exportState.approval && ['approved', 'approved_with_changes'].includes(exportState.approval.status) ? (
        <p className="adm-msg ok">{tr('Export approved ({number}); the download can be used once.', { number: exportState.approval.number })} <a className="adm-btn small" href={withParams('/staff/reports/export', { ...params, approval: String(exportState.approval.id) })}>{tr('Download CSV')}</a></p>
      ) : exportState.approval ? (
        <p className="adm-msg info">{tr('Waiting for the Owner to approve this export ({number}).', { number: exportState.approval.number })}</p>
      ) : sp.needs ? (
        <section className="adm-card" style={{ marginBottom: 16 }}>
          <p style={{ marginTop: 0 }}>{tr('This export has {n} rows, above what you can export without approval. Narrow the dates, or ask the Owner.', { n: Number(sp.needs).toLocaleString() })}</p>
          <form action={requestReportExportAction} className="adm-filters">
            <input type="hidden" name="r" value={key} /><input type="hidden" name="from" value={from} /><input type="hidden" name="to" value={to} /><input type="hidden" name="location" value={locationId ?? ''} /><input type="hidden" name="rows" value={sp.needs} />
            <label>{tr('Reason')} <select name="reason">{APPROVAL_REASONS.export.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
            <label className="grow">{tr('Note')} <input name="note" /></label>
            <button className="adm-btn">{tr('Ask for approval')}</button>
          </form>
        </section>
      ) : null)}
      <div className="adm-row" style={{ marginBottom: 16 }}>
        {access.keys.map((k) => <a key={k} className={`adm-btn small ${k === key ? '' : 'ghost'}`} href={k === 'day' ? '/staff/reports/day' : withParams('/staff/reports', { ...params, r: k })}>{tr.msg(REPORTS[k].label)}</a>)}
      </div>
      <form className="adm-filters">
        <input type="hidden" name="r" value={key} />
        {key !== 'stock' && key !== 'payables' && key !== 'receivables' && !access.ownOnly && <><label>{tr('From')}<input type="date" name="from" defaultValue={from} /></label><label>{tr('To')}<input type="date" name="to" defaultValue={to} /></label></>}
        {(key === 'payables' || key === 'receivables') && <label>{tr('As of')}<input type="date" name="to" defaultValue={to} /></label>}
        {['sales', 'tenders', 'products', 'stock', 'profit'].includes(key) && <label>{tr('Location')}<select name="location" defaultValue={sp.location ?? ''}><option value="">{tr('All')}</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select></label>}
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>
      {/* A reversed range said only "No sales in this range." (QA loop 2026-12-03, B4-25) */}
      {from > to && key !== 'stock' && key !== 'payables' && key !== 'receivables' && !access.ownOnly && <p className="adm-msg bad">{tr('From is after To. Swap the dates and press Show.')}</p>}
      <div className="adm-table-wrap">{body}</div>
    </>
  );
}
