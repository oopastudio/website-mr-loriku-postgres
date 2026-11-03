import type { Metadata } from 'next';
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
import { canExport, REPORTS, reportAccess, seesCost, type ReportKey } from './access';

export const metadata: Metadata = { title: 'Reports' };
const money = (c: number | string) => `${Number(c) < 0 ? '−' : ''}$${(Math.abs(Number(c)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };
const minor = (c: number | string, cur: string) => (cur === 'USD' ? money(c) : `${(Number(c) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`);
const TENDER: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', wallet: 'Mobile wallet', store_credit: 'Store credit' };

type Params = { r?: string; from?: string; to?: string; location?: string };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requireStaff();
  const access = reportAccess(s.actor);
  if (!access.keys.length) return <NotAllowed />;
  const sp = await searchParams;
  const key = (access.keys.includes(sp.r as ReportKey) ? sp.r : access.keys[0]) as ReportKey;
  if (key === 'day') redirect('/admin/reports/day');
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

  const body = await withOrg(async (tx) => {
    // A Cashier sees their own shift: the sales in the cash session of their latest sale, whatever the dates
    if (access.ownOnly) Object.assign(range, { shiftId: await ownShift(tx, s.staff.id), from: '2000-01-01', to: t });
    if (key === 'sales') {
      const rows = await salesByDay(tx, range);
      const sum = rows.reduce((a, r) => ({ orders: a.orders + r.orders, gross: a.gross + r.gross, discounts: a.discounts + r.discounts, net: a.net + r.net, tax: a.tax + r.tax, total: a.total + r.total, cost: a.cost + r.cost, profit: a.profit + r.profit, uncovered: a.uncovered + r.uncovered }), { orders: 0, gross: 0, discounts: 0, net: 0, tax: 0, total: 0, cost: 0, profit: 0, uncovered: 0 });
      const cells = (r: typeof sum) => [r.orders.toLocaleString(), money(r.gross), money(-r.discounts), money(r.net), money(r.tax), money(r.total), ...(cost ? [money(r.profit), money(r.uncovered)] : [])];
      return (
        <>
          {access.ownOnly && <p className="adm-msg info">Your own sales in your latest shift.</p>}
          <table className="adm-table">
            <thead><tr><th>Day</th><th className="adm-num">Sales</th><th className="adm-num">Gross</th><th className="adm-num">Discounts</th><th className="adm-num">Net</th><th className="adm-num">Tax</th><th className="adm-num">Total</th>{cost && <><th className="adm-num">Gross profit</th><th className="adm-num">Net without cost</th></>}</tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.day}><td>{fmtDay(r.day)}</td>{cells(r).map((c, i) => <td key={i} className="adm-num">{c}</td>)}</tr>)}
              {!rows.length && <tr><td colSpan={cost ? 9 : 7} className="adm-muted">No sales in this range.</td></tr>}
              {rows.length > 1 && <tr><td><b>Total</b></td>{cells(sum).map((c, i) => <td key={i} className="adm-num"><b>{c}</b></td>)}</tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>{cost && 'Gross profit counts only lines with a recorded cost; “net without cost” is the sales it can’t cover yet (items received before purchasing started have none). '}Voided and training sales are left out.</p>
        </>
      );
    }
    if (key === 'tenders') {
      const rows = await paymentsByTender(tx, range);
      return (
        <table className="adm-table">
          <thead><tr><th>Tender</th><th>Status</th><th className="adm-num">Payments</th><th className="adm-num">Amount</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={`${r.method}${r.status}`}><td>{TENDER[r.method] ?? r.method}</td><td>{r.status}</td><td className="adm-num">{r.count}</td><td className="adm-num">{money(r.amount)}</td></tr>)}
            {!rows.length && <tr><td colSpan={4} className="adm-muted">No payments in this range.</td></tr>}
            {rows.length > 0 && <tr><td colSpan={3}><b>Total</b></td><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.amount), 0))}</b></td></tr>}
          </tbody>
        </table>
      );
    }
    if (key === 'products') {
      const rows = await salesByProduct(tx, range);
      return (
        <table className="adm-table">
          <thead><tr><th>Item</th><th>SKU</th><th className="adm-num">Units</th><th className="adm-num">Net sales</th>{cost && <th className="adm-num">Cost</th>}</tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i}><td>{r.title}</td><td><code>{r.sku}</code></td><td className="adm-num">{r.qty}</td><td className="adm-num">{money(r.net)}</td>{cost && <td className="adm-num">{Number(r.cost) ? money(r.cost) : '—'}</td>}</tr>)}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">No sales in this range.</td></tr>}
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
            <thead><tr><th>Category</th><th className="adm-num">Units</th><th className="adm-num">Net sales</th><th className="adm-num">Cost of goods</th><th className="adm-num">Landed adjustments</th><th className="adm-num">Gross profit</th><th className="adm-num">Margin</th><th className="adm-num">Net without cost</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.category}><td>{r.category}</td><td className="adm-num">{r.units}</td><td className="adm-num">{money(r.net)}</td><td className="adm-num">{money(r.cost)}</td><td className="adm-num">{r.adjustments ? money(r.adjustments) : ''}</td><td className="adm-num">{money(r.profit)}</td><td className="adm-num">{r.margin == null ? '—' : `${(r.margin * 100).toFixed(1)}%`}</td><td className="adm-num">{r.uncovered ? money(r.uncovered) : ''}</td></tr>)}
              {!rows.length && <tr><td colSpan={8} className="adm-muted">No sales in this range.</td></tr>}
              {rows.length > 1 && <tr><td><b>Total</b></td><td /><td className="adm-num"><b>{money(t.net)}</b></td><td className="adm-num"><b>{money(t.cost)}</b></td><td className="adm-num"><b>{money(t.adjustments)}</b></td><td className="adm-num"><b>{money(t.profit)}</b></td><td className="adm-num"><b>{margin(t.profit, t.net, t.uncovered)}</b></td><td className="adm-num"><b>{money(t.uncovered)}</b></td></tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>From the sales summaries (refreshed every 15 minutes). Margin is on sales that have a cost; “net without cost” is left out of it. Landed adjustments are freight or duty added after the units were sold.</p>
        </>
      );
    }
    if (key === 'purchases') {
      const rows = await purchasesBySupplier(tx, from, to);
      return (
        <table className="adm-table">
          <thead><tr><th>Supplier</th><th>Currency</th><th className="adm-num">Orders</th><th className="adm-num">Goods received</th><th className="adm-num">Landed cost (USD)</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={`${r.code}${r.currency}`}><td>{r.name}<div className="adm-sub">{r.code}</div></td><td>{r.currency}</td><td className="adm-num">{r.orders}</td><td className="adm-num">{minor(r.amount, r.currency)}</td><td className="adm-num">{money(r.landed_usd)}</td></tr>)}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">Nothing received in this range.</td></tr>}
            {rows.length > 1 && <tr><td colSpan={4}><b>Total</b></td><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.landed_usd), 0))}</b></td></tr>}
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
            <thead><tr><th>{key === 'payables' ? 'Supplier' : 'Account'}</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{BUCKET_LABEL[b]}</th>)}<th className="adm-num">{key === 'payables' ? 'USD (costed)' : 'Unapplied credit'}</th><th className="adm-num">Total</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={`${r.name}${r.currency}`}><td>{r.name}{r.currency !== 'USD' && <div className="adm-sub">{r.currency}</div>}</td>{BUCKETS.map((b) => <td key={b} className="adm-num">{r.b[b] ? minor(r.b[b], r.currency) : ''}</td>)}<td className="adm-num">{r.extra}</td><td className="adm-num"><b>{minor(r.total, r.currency)}</b></td></tr>)}
              {!rows.length && <tr><td colSpan={8} className="adm-muted">Nothing outstanding.</td></tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>As of {to}, by days past the due date.</p>
        </>
      );
    }
    const rows = await stockValue(tx, locationId);
    return (
      <>
        <table className="adm-table">
          <thead><tr><th>Category</th><th className="adm-num">Units on hand</th>{cost && <><th className="adm-num">Value at average cost</th><th className="adm-num">Items with no cost yet</th></>}</tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.path}><td>{r.category}</td><td className="adm-num">{Number(r.units).toLocaleString()}</td>{cost && <><td className="adm-num">{money(r.value)}</td><td className="adm-num">{r.uncosted || ''}</td></>}</tr>)}
            {!rows.length && <tr><td colSpan={cost ? 4 : 2} className="adm-muted">No stock recorded.</td></tr>}
            {rows.length > 0 && <tr><td><b>Total</b></td><td className="adm-num"><b>{rows.reduce((n, r) => n + Number(r.units), 0).toLocaleString()}</b></td>{cost && <><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.value), 0))}</b></td><td /></>}</tr>}
          </tbody>
        </table>
        <p className="adm-sub" style={{ padding: '0 12px' }}>As of now; units are checked against the stock ledger.{cost && ' Costs come from purchase receipts and opening stock.'}</p>
      </>
    );
  }, orgId);

  return (
    <>
      <div className="adm-between">
        <h1>Reports</h1>
        {canExport(s.actor) && <a className="adm-btn ghost" href={withParams('/admin/reports/export', params)}>Export CSV</a>}
      </div>
      <div className="adm-row" style={{ marginBottom: 14 }}>
        {access.keys.map((k) => <a key={k} className={`adm-btn small ${k === key ? '' : 'ghost'}`} href={k === 'day' ? '/admin/reports/day' : withParams('/admin/reports', { ...params, r: k })}>{REPORTS[k].label}</a>)}
      </div>
      <form className="adm-filters">
        <input type="hidden" name="r" value={key} />
        {key !== 'stock' && key !== 'payables' && key !== 'receivables' && !access.ownOnly && <><label>From<input type="date" name="from" defaultValue={from} /></label><label>To<input type="date" name="to" defaultValue={to} /></label></>}
        {(key === 'payables' || key === 'receivables') && <label>As of<input type="date" name="to" defaultValue={to} /></label>}
        {['sales', 'tenders', 'products', 'stock', 'profit'].includes(key) && <label>Location<select name="location" defaultValue={sp.location ?? ''}><option value="">All</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select></label>}
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">{body}</div>
    </>
  );
}
