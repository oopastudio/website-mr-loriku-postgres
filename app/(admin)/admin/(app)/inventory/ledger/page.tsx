import type { Metadata } from 'next';
import { and, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { staff } from '@/modules/identity/schema';
import { ledgerEntries, lots, stockItems } from '@/modules/inventory/schema';
import { REASONS } from '@/modules/inventory/service';
import { ledgerWhere, type LedgerFilters } from '../queries';
import { NotAllowed } from '../../NotAllowed';
import { withParams } from '../../Pager';
import { fmtDate, listLocations } from '../../data';

export const metadata: Metadata = { title: 'Stock history' };
const PAGE = 100;

export default async function LedgerPage({ searchParams }: { searchParams: Promise<LedgerFilters> }) {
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
  const { before: _before, ...filters } = f;
  void _before;

  return (
    <>
      <div className="adm-between">
        <h1>Stock history</h1>
        {can(s.actor, 'data.export') && <a className="adm-btn ghost" href={withParams('/admin/inventory/ledger/export', filters)}>Export CSV</a>}
      </div>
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
      {rows.length === PAGE && <p><a href={withParams('/admin/inventory/ledger', { ...filters, before: rows.at(-1)!.e.id })}>Older →</a></p>}
    </>
  );
}
