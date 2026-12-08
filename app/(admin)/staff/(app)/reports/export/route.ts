import { getStaffSession } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { agedReceivables } from '@/modules/customers/service';
import { agedPayables, purchasesBySupplier } from '@/modules/purchasing/payables';
import { ownShift, paymentsByTender, salesByDay, salesByProduct, stockValue } from '@/modules/reporting/service';
import { profitByCategory } from '@/modules/reporting/summaries';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError } from '@/modules/approvals/service';
import { authoriseExport, ExportNeedsApproval } from '@/modules/finance/exports';
import { reportAccess, reportExportRef, seesCost, type ReportKey } from '../access';

// Every report exports to CSV (spec section 8) for roles with data.export, within the Accountant's row limit;
// exports are logged. Cost columns go only to roles with cost.view.
// Text that could start a formula is neutralised; plain numbers (negatives too) stay numbers (29 Nov test, Low)
const NUMBER = /^-?\d+(\.\d+)?$/;
const cell = (v: unknown) => { const s = v == null ? '' : String(v); return NUMBER.test(s) ? s : `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
const dollars = (c: unknown) => (Number(c) / 100).toFixed(2);

export async function GET(req: Request) {
  const s = await getStaffSession();
  if (!s?.twoFactorPassed) return new Response('Sign in first', { status: 401 });
  const access = reportAccess(s.actor);
  const q = Object.fromEntries(new URL(req.url).searchParams);
  const key = q.r as ReportKey;
  if (!access.keys.includes(key) || key === 'day') return new Response('Not available', { status: 403 });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
  const range = { from: /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from : `${today.slice(0, 8)}01`, to: /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '') ? q.to : today, locationId: Number(q.location) || null, staffId: access.ownOnly ? s.staff.id : null };
  const cost = seesCost(s.actor);
  const ref = reportExportRef(key, range);
  let rows: unknown[][];
  try {
    rows = await withOrg(async (tx) => {
      if (access.ownOnly) Object.assign(range, { shiftId: await ownShift(tx, s.staff.id), from: '2000-01-01' });
      let out: unknown[][];
      if (key === 'sales') out = [['day', 'sales', 'gross', 'discounts', 'net', 'tax', 'total', 'cost', 'gross_profit', 'net_without_cost'], ...(await salesByDay(tx, range)).map((r) => [r.day, r.orders, dollars(r.gross), dollars(r.discounts), dollars(r.net), dollars(r.tax), dollars(r.total), dollars(r.cost), dollars(r.profit), dollars(r.uncovered)])];
      else if (key === 'tenders') out = [['tender', 'status', 'payments', 'amount'], ...(await paymentsByTender(tx, range)).map((r) => [r.method, r.status, r.count, dollars(r.amount)])];
      else if (key === 'products') out = [['sku', 'item', 'units', 'net_sales', 'cost'], ...(await salesByProduct(tx, range, 5000)).map((r) => [r.sku, r.title, r.qty, dollars(r.net), dollars(r.cost)])];
      else if (key === 'profit') out = [['category', 'units', 'net_sales', 'cost_of_goods', 'landed_adjustments', 'gross_profit', 'margin_percent', 'net_without_cost'], ...(await profitByCategory(tx, range)).map((r) => [r.category, r.units, dollars(r.net), dollars(r.cost), dollars(r.adjustments), dollars(r.profit), r.margin == null ? '' : (r.margin * 100).toFixed(1), dollars(r.uncovered)])];
      else if (key === 'purchases') out = [['supplier_code', 'supplier', 'currency', 'orders', 'goods_received', 'landed_usd'], ...(await purchasesBySupplier(tx, range.from, range.to)).map((r) => [r.code, r.name, r.currency, r.orders, dollars(r.amount), dollars(r.landed_usd)])];
      else if (key === 'payables') out = [['supplier_code', 'supplier', 'currency', 'not_due', 'd1_30', 'd31_60', 'd61_90', 'd90_plus', 'total', 'usd_costed'], ...(await agedPayables(tx, range.to)).map((r) => [r.code, r.supplier, r.currency, dollars(r.current), dollars(r.d1_30), dollars(r.d31_60), dollars(r.d61_90), dollars(r.d90_plus), dollars(r.total), dollars(r.usd)])];
      else if (key === 'receivables') out = [['account_code', 'account', 'not_due', 'd1_30', 'd31_60', 'd61_90', 'd90_plus', 'unapplied_credit', 'balance'], ...(await agedReceivables(tx, range.to)).map((r) => [r.code, r.company, dollars(r.current), dollars(r.d1_30), dollars(r.d31_60), dollars(r.d61_90), dollars(r.d90_plus), dollars(-r.unallocated), dollars(r.total - r.unallocated)])];
      else out = [['category', 'units_on_hand', 'value_at_average_cost', 'items_without_cost'], ...(await stockValue(tx, range.locationId)).map((r) => [r.category, r.units, dollars(r.value), r.uncosted])];
      // Without cost.view the cost, profit and value columns are left out
      const hidden = /cost|profit|margin|landed|value|usd/;
      if (!cost && key !== 'purchases' && key !== 'payables') { const keep = out[0].map((h, i) => (hidden.test(String(h)) ? -1 : i)).filter((i) => i >= 0); out = out.map((r) => keep.map((i) => r[i])); }
      await authoriseExport(tx, s.actor, { refId: ref, rows: out.length - 1, approvalId: Number(q.approval) || null, range: { report: key, ...range } });
      return out;
    }, s.actor.organisationId);
  } catch (e) {
    if (e instanceof PermissionDenied) return new Response('Your role doesn’t include exports.', { status: 403 });
    // Above the row limit the export becomes an approval request, as stock history does (29 Nov test, M13)
    if (e instanceof ExportNeedsApproval) {
      const back = new URLSearchParams({ r: key, from: range.from, to: range.to, needs: String(e.rows) });
      if (range.locationId) back.set('location', String(range.locationId));
      return Response.redirect(new URL(`/staff/reports?${back}`, req.url), 303);
    }
    if (e instanceof ApprovalError) return new Response(e.message, { status: 403 });
    throw e;
  }
  return new Response(rows.map((r) => r.map(cell).join(',')).join('\r\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${key}_${range.from}_${range.to}.csv"`, 'Cache-Control': 'no-store' },
  });
}
