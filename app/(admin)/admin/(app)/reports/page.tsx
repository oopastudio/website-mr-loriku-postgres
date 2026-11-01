import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { paymentsByTender, salesByDay, salesByProduct, stockValue } from '@/modules/reporting/service';
import { NotAllowed } from '../NotAllowed';
import { withParams } from '../Pager';
import { listLocations } from '../data';
import { REPORTS, reportAccess, type ReportKey } from './access';

export const metadata: Metadata = { title: 'Reports' };
const money = (c: number | string) => `${Number(c) < 0 ? '−' : ''}$${(Math.abs(Number(c)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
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

  const body = await withOrg(async (tx) => {
    if (key === 'sales') {
      const rows = await salesByDay(tx, range);
      const sum = rows.reduce((a, r) => ({ orders: a.orders + r.orders, gross: a.gross + r.gross, discounts: a.discounts + r.discounts, net: a.net + r.net, tax: a.tax + r.tax, total: a.total + r.total, cost: a.cost + r.cost, profit: a.profit + r.profit, uncovered: a.uncovered + r.uncovered }), { orders: 0, gross: 0, discounts: 0, net: 0, tax: 0, total: 0, cost: 0, profit: 0, uncovered: 0 });
      const cells = (r: typeof sum) => [r.orders.toLocaleString(), money(r.gross), money(-r.discounts), money(r.net), money(r.tax), money(r.total), money(r.profit), money(r.uncovered)];
      return (
        <>
          {access.ownOnly && <p className="adm-msg info">Your own sales only.</p>}
          <table className="adm-table">
            <thead><tr><th>Day</th><th className="adm-num">Sales</th><th className="adm-num">Gross</th><th className="adm-num">Discounts</th><th className="adm-num">Net</th><th className="adm-num">Tax</th><th className="adm-num">Total</th><th className="adm-num">Gross profit</th><th className="adm-num">Net without cost</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.day}><td>{r.day}</td>{cells(r).map((c, i) => <td key={i} className="adm-num">{c}</td>)}</tr>)}
              {!rows.length && <tr><td colSpan={9} className="adm-muted">No sales in this range.</td></tr>}
              {rows.length > 1 && <tr><td><b>Total</b></td>{cells(sum).map((c, i) => <td key={i} className="adm-num"><b>{c}</b></td>)}</tr>}
            </tbody>
          </table>
          <p className="adm-sub" style={{ padding: '0 12px' }}>Gross profit counts only lines with a recorded cost; “net without cost” is the sales it can’t cover yet (costs arrive with purchasing, M5). Voided and training sales are left out.</p>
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
          <thead><tr><th>Item</th><th>SKU</th><th className="adm-num">Units</th><th className="adm-num">Net sales</th><th className="adm-num">Cost</th></tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={i}><td>{r.title}</td><td><code>{r.sku}</code></td><td className="adm-num">{r.qty}</td><td className="adm-num">{money(r.net)}</td><td className="adm-num">{Number(r.cost) ? money(r.cost) : '—'}</td></tr>)}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">No sales in this range.</td></tr>}
          </tbody>
        </table>
      );
    }
    const rows = await stockValue(tx, locationId);
    return (
      <>
        <table className="adm-table">
          <thead><tr><th>Category</th><th className="adm-num">Units on hand</th><th className="adm-num">Value at average cost</th><th className="adm-num">Items with no cost yet</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.path}><td>{r.category}</td><td className="adm-num">{Number(r.units).toLocaleString()}</td><td className="adm-num">{money(r.value)}</td><td className="adm-num">{r.uncosted || ''}</td></tr>)}
            {!rows.length && <tr><td colSpan={4} className="adm-muted">No stock recorded.</td></tr>}
            {rows.length > 0 && <tr><td><b>Total</b></td><td className="adm-num"><b>{rows.reduce((n, r) => n + Number(r.units), 0).toLocaleString()}</b></td><td className="adm-num"><b>{money(rows.reduce((n, r) => n + Number(r.value), 0))}</b></td><td /></tr>}
          </tbody>
        </table>
        <p className="adm-sub" style={{ padding: '0 12px' }}>As of now; units are checked against the stock ledger. Costs come from purchase receipts (M5), so most items show no cost yet.</p>
      </>
    );
  }, orgId);

  return (
    <>
      <div className="adm-between">
        <h1>Reports</h1>
        <a className="adm-btn ghost" href={withParams('/admin/reports/export', params)}>Export CSV</a>
      </div>
      <div className="adm-row" style={{ marginBottom: 14 }}>
        {access.keys.map((k) => <a key={k} className={`adm-btn small ${k === key ? '' : 'ghost'}`} href={k === 'day' ? '/admin/reports/day' : withParams('/admin/reports', { ...params, r: k })}>{REPORTS[k].label}</a>)}
      </div>
      <form className="adm-filters">
        <input type="hidden" name="r" value={key} />
        {key !== 'stock' && <><label>From<input type="date" name="from" defaultValue={from} /></label><label>To<input type="date" name="to" defaultValue={to} /></label></>}
        <label>Location<select name="location" defaultValue={sp.location ?? ''}><option value="">All</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select></label>
        <button className="adm-btn ghost">Show</button>
      </form>
      <div className="adm-table-wrap">{body}</div>
    </>
  );
}
