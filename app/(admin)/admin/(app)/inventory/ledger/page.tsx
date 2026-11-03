import type { Metadata } from 'next';
import { and, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { REASONS as APPROVAL_REASONS } from '@/modules/approvals/service';
import { exportApproval } from '@/modules/finance/exports';
import { products, variants } from '@/modules/catalogue/schema';
import { staff } from '@/modules/identity/schema';
import { ledgerEntries, lots, stockItems } from '@/modules/inventory/schema';
import { REASONS } from '@/modules/inventory/service';
import { requestLedgerExportAction } from '../actions';
import { ledgerExportRef, ledgerFilters, ledgerWhere, type LedgerFilters } from '../queries';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { withParams } from '../../Pager';
import { fmtDate, listLocations } from '../../data';

export const metadata: Metadata = { title: 'Stock history' };
const PAGE = 100;

export default async function LedgerPage({ searchParams }: { searchParams: Promise<LedgerFilters & { needs?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'stock.view')) return <NotAllowed />;
  const f = await searchParams;
  const orgId = s.actor.organisationId;
  const [locations, people, rows] = await Promise.all([
    listLocations(orgId),
    withOrg((tx) => tx.select({ id: staff.id, name: staff.name }).from(staff), orgId),
    withOrg((tx) => tx.select({ e: ledgerEntries, sku: variants.sku, variant: variants.title, product: products.title, who: staff.name, lot: lots.code })
      .from(ledgerEntries).innerJoin(stockItems, eq(stockItems.id, ledgerEntries.stockItemId)).innerJoin(variants, eq(variants.id, stockItems.variantId))
      .innerJoin(products, eq(products.id, variants.productId)).leftJoin(staff, eq(staff.id, ledgerEntries.staffId)).leftJoin(lots, eq(lots.id, ledgerEntries.lotId))
      .where(and(...ledgerWhere(f))).orderBy(desc(ledgerEntries.id)).limit(PAGE), orgId),
  ]);
  const locCode = new Map(locations.map((l) => [l.id, l.code]));
  // Above the Accountant's row limit the export goes through an approval for these filters
  const exportState = decide(s.actor, 'data.export').outcome === 'limited' ? { approval: await withOrg((tx) => exportApproval(tx, s.actor, ledgerExportRef(f)), orgId) } : null;

  return (
    <>
      <div className="adm-between">
        <h1>Stock history</h1>
        {can(s.actor, 'data.export') && <a className="adm-btn ghost" href={withParams('/admin/inventory/ledger/export', ledgerFilters(f))}>Export CSV</a>}
      </div>
      <Flash ok={f.ok} error={f.error} />
      {exportState && (exportState.approval && ['approved', 'approved_with_changes'].includes(exportState.approval.status) ? (
        <p className="adm-msg ok">Export approved ({exportState.approval.number}); the download can be used once. <a className="adm-btn small" href={withParams('/admin/inventory/ledger/export', { ...ledgerFilters(f), approval: String(exportState.approval.id) })}>Download CSV</a></p>
      ) : exportState.approval ? (
        <p className="adm-msg info">Waiting for the Owner to approve this export ({exportState.approval.number}).</p>
      ) : f.needs ? (
        <section className="adm-card" style={{ marginBottom: 16 }}>
          <p style={{ marginTop: 0 }}>This export has {Number(f.needs).toLocaleString()} rows, above what you can export without approval. Narrow the filters, or ask the Owner.</p>
          <form action={requestLedgerExportAction} className="adm-filters">
            <input type="hidden" name="filters" value={JSON.stringify(ledgerFilters(f))} /><input type="hidden" name="rows" value={f.needs} />
            <label>Reason <select name="reason">{APPROVAL_REASONS.export.map((r) => <option key={r}>{r}</option>)}</select></label>
            <label className="grow">Note <input name="note" /></label>
            <button className="adm-btn">Ask for approval</button>
          </form>
        </section>
      ) : null)}
      <p className="adm-muted">Every stock change, newest first. Entries are permanent: a mistake is fixed with a new correction, never by editing.</p>
      <form className="adm-filters">
        {f.item && <input type="hidden" name="item" value={f.item} />}
        <select name="location" defaultValue={f.location ?? ''} aria-label="Location"><option value="">All locations</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select>
        <select name="reason" defaultValue={f.reason ?? ''} aria-label="Reason"><option value="">All reasons</option>{REASONS.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}</select>
        <select name="staff" defaultValue={f.staff ?? ''} aria-label="Staff"><option value="">Anyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input type="date" name="from" defaultValue={f.from} aria-label="From" />
        <input type="date" name="to" defaultValue={f.to} aria-label="To" />
        <button className="adm-btn ghost">Filter</button>
        {f.item && <a href="/admin/inventory/ledger" className="adm-sub">Clear item filter</a>}
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>When</th><th>Item</th><th>Reason</th><th>State</th><th className="adm-num">Change</th><th className="adm-num">After</th><th>Lot</th><th>Where</th><th>By</th></tr></thead>
          <tbody>
            {rows.map(({ e, sku, variant, product, who, lot }) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.createdAt)}</td>
                <td><a href={`/admin/inventory/${e.stockItemId}?location=${e.locationId}`}>{product}</a><div className="adm-sub">{variant} · {sku}</div></td>
                <td><code>{e.reason}</code>{e.refId && <div className="adm-sub">{e.refId}</div>}{e.note && <div className="adm-sub">{e.note}</div>}</td>
                <td>{e.state.replace('_', ' ')}</td>
                <td className={`adm-num ${e.delta < 0 ? 'adm-neg' : 'adm-pos'}`}>{e.delta > 0 ? '+' : ''}{e.delta}</td>
                <td className="adm-num">{e.qtyAfter}</td>
                <td><code>{lot ?? ''}</code></td>
                <td>{locCode.get(e.locationId)}</td>
                <td>{who ?? '—'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="adm-muted">No stock movements match.</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length === PAGE && <p><a href={withParams('/admin/inventory/ledger', { ...ledgerFilters(f), before: rows.at(-1)!.e.id })}>Older →</a></p>}
    </>
  );
}
