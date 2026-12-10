import type { Metadata } from 'next';
import { variantIdFromCode } from '@/lib/barcode';
import { staffTr } from '@/lib/i18n/server';
import { and, asc, eq, ilike as likeOp, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { listLocations } from '../data';
import { PAGE_SIZE, pageOf } from './queries';
import { canCounts } from '../access';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Inventory') };
}

type Params = { q?: string; location?: string; show?: string; page?: string };

export default async function StockPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'stock.view')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = pageOf(sp.page);
  const orgId = s.actor.organisationId;
  const locations = await listLocations(orgId);
  const locationId = Number(sp.location) || locations[0]?.id;
  const show = sp.show ?? 'stocked';

  const where: SQL[] = [eq(stockItems.tracked, true)];
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    const labelId = variantIdFromCode(sp.q); // a scanned internal label code (29 Nov test, R2-M13)
    where.push(labelId ? eq(variants.id, labelId) : or(likeOp(products.title, like), likeOp(variants.sku, like), likeOp(variants.barcode, like))!);
  }
  if (show === 'stocked') where.push(sql`(${stockLevels.available} + ${stockLevels.committed} + ${stockLevels.damaged} + ${stockLevels.onHold} + ${stockLevels.incoming}) <> 0`);
  if (show === 'negative') where.push(sql`${stockLevels.available} < 0`);

  const rows = await withOrg(
    (tx) => tx.select({ id: stockItems.id, sku: variants.sku, variant: variants.title, product: products.title, productId: products.id, l: stockLevels })
      .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
      .leftJoin(stockLevels, and(eq(stockLevels.stockItemId, stockItems.id), eq(stockLevels.locationId, locationId)))
      .where(and(...where)).orderBy(asc(products.title), asc(variants.position)).limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE),
    orgId,
  );
  const hasMore = rows.length > PAGE_SIZE;
  const list = rows.slice(0, PAGE_SIZE);
  const here = (p: Record<string, string | number | undefined>) => withParams('/staff/inventory', { q: sp.q, location: sp.location, show: sp.show, ...p });
  const n = (v: number | undefined) => (v ? v.toLocaleString() : <span className="adm-muted">0</span>);

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Inventory')}</h1>
        <div className="adm-row">
          {canCounts(s.actor) && <a className="adm-btn ghost" href="/staff/inventory/counts">{tr('Stock counts')}</a>}
          <a className="adm-btn ghost" href="/staff/inventory/ledger">{tr('Stock history')}</a>
        </div>
      </div>
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Search name, SKU or barcode')} defaultValue={sp.q} />
        <select name="location" defaultValue={String(locationId)} aria-label={tr('Location')}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select>
        <select name="show" defaultValue={show} aria-label={tr('Show')}>
          <option value="stocked">{tr('Items with stock')}</option>
          <option value="all">{tr('All items')}</option>
          <option value="negative">{tr('Negative available')}</option>
        </select>
        <button className="adm-btn ghost">{tr('Filter')}</button>
      </form>
      {show === 'stocked' && !list.length && !sp.q && (
        <p className="adm-msg info">{tr('No stock recorded yet. Opening stock goes in through a')} {canCounts(s.actor) ? <a href="/staff/inventory/counts">{tr('stock count')}</a> : tr('stock count')}{tr(', which a Manager approves; or search “All items” to add stock to one item.')}</p>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Item')}</th><th>{tr('SKU')}</th><th className="adm-num">{tr('Available')}</th><th className="adm-num">{tr('Committed')}</th><th className="adm-num">{tr('Damaged')}</th><th className="adm-num">{tr('On hold')}</th><th className="adm-num">{tr('On hand')}</th><th className="adm-num">{tr('Incoming')}</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td><a href={`/staff/inventory/${r.id}?location=${locationId}`}>{r.product}</a><div className="adm-sub">{r.variant}</div></td>
                <td><code>{r.sku || '—'}</code></td>
                <td className={`adm-num${(r.l?.available ?? 0) < 0 ? ' adm-neg' : ''}`}>{n(r.l?.available)}</td>
                <td className="adm-num">{n(r.l?.committed)}</td>
                <td className="adm-num">{n(r.l?.damaged)}</td>
                <td className="adm-num">{n(r.l?.onHold)}</td>
                <td className="adm-num"><b>{n(r.l ? r.l.available + r.l.committed + r.l.damaged + r.l.onHold : 0)}</b></td>
                <td className="adm-num">{n(r.l?.incoming)}</td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={8}>{tr('Nothing to show.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={hasMore} href={(p) => here({ page: p })} />
    </>
  );
}
