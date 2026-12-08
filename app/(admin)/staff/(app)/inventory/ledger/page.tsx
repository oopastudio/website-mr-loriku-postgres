import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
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
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Stock history') };
}
const PAGE = 100;

export default async function LedgerPage({ searchParams }: { searchParams: Promise<LedgerFilters & { needs?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'stock.view')) return <NotAllowed />;
  const tr = await staffTr();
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
        <h1>{tr('Stock history')}</h1>
        {can(s.actor, 'data.export') && <a className="adm-btn ghost" href={withParams('/staff/inventory/ledger/export', ledgerFilters(f))}>{tr('Export CSV')}</a>}
      </div>
      <Flash ok={f.ok} error={f.error} />
      {exportState && (exportState.approval && ['approved', 'approved_with_changes'].includes(exportState.approval.status) ? (
        <p className="adm-msg ok">{tr('Export approved ({number}); the download can be used once.', { number: exportState.approval.number })} <a className="adm-btn small" href={withParams('/staff/inventory/ledger/export', { ...ledgerFilters(f), approval: String(exportState.approval.id) })}>{tr('Download CSV')}</a></p>
      ) : exportState.approval ? (
        <p className="adm-msg info">{tr('Waiting for the Owner to approve this export ({number}).', { number: exportState.approval.number })}</p>
      ) : f.needs ? (
        <section className="adm-card" style={{ marginBottom: 16 }}>
          <p style={{ marginTop: 0 }}>{tr('This export has {n} rows, above what you can export without approval. Narrow the filters, or ask the Owner.', { n: Number(f.needs).toLocaleString() })}</p>
          <form action={requestLedgerExportAction} className="adm-filters">
            <input type="hidden" name="filters" value={JSON.stringify(ledgerFilters(f))} /><input type="hidden" name="rows" value={f.needs} />
            <label>{tr('Reason')} <select name="reason">{APPROVAL_REASONS.export.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
            <label className="grow">{tr('Note')} <input name="note" /></label>
            <button className="adm-btn">{tr('Ask for approval')}</button>
          </form>
        </section>
      ) : null)}
      <p className="adm-muted">{tr('Every stock change, newest first. Entries are permanent: a mistake is fixed with a new correction, never by editing.')}</p>
      <form className="adm-filters">
        {f.item && <input type="hidden" name="item" value={f.item} />}
        <select name="location" defaultValue={f.location ?? ''} aria-label={tr('Location')}><option value="">{tr('All locations')}</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select>
        <select name="reason" defaultValue={f.reason ?? ''} aria-label={tr('Reason')}><option value="">{tr('All reasons')}</option>{REASONS.map((r) => <option key={r} value={r}>{statusLabel(tr, r)}</option>)}</select>
        <select name="staff" defaultValue={f.staff ?? ''} aria-label={tr('Staff')}><option value="">{tr('Anyone')}</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input type="date" name="from" defaultValue={f.from} aria-label={tr('From')} />
        <input type="date" name="to" defaultValue={f.to} aria-label={tr('To')} />
        <button className="adm-btn ghost">{tr('Filter')}</button>
        {f.item && <a href="/staff/inventory/ledger" className="adm-sub">{tr('Clear item filter')}</a>}
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('When')}</th><th>{tr('Item')}</th><th>{tr('Reason')}</th><th>{tr('State')}</th><th className="adm-num">{tr('Change')}</th><th className="adm-num">{tr('After')}</th><th>{tr('Lot')}</th><th>{tr('Where')}</th><th>{tr('By')}</th></tr></thead>
          <tbody>
            {rows.map(({ e, sku, variant, product, who, lot }) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.createdAt, tr.lang)}</td>
                <td><a href={`/staff/inventory/${e.stockItemId}?location=${e.locationId}`}>{product}</a><div className="adm-sub">{variant} · {sku}</div></td>
                <td><code>{e.reason}</code>{e.refId && <div className="adm-sub">{e.refId}</div>}{e.note && <div className="adm-sub">{e.note}</div>}</td>
                <td>{statusLabel(tr, e.state)}</td>
                <td className={`adm-num ${e.delta < 0 ? 'adm-neg' : 'adm-pos'}`}>{e.delta > 0 ? '+' : ''}{e.delta}</td>
                <td className="adm-num">{e.qtyAfter}</td>
                <td><code>{lot ?? ''}</code></td>
                <td>{locCode.get(e.locationId)}</td>
                <td>{who ?? '—'}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={9}>{tr('No stock movements match.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {rows.length === PAGE && <p><a href={withParams('/staff/inventory/ledger', { ...ledgerFilters(f), before: rows.at(-1)!.e.id })}>{tr('Older')}</a></p>}
    </>
  );
}
