import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { notFound } from 'next/navigation';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { categories, products, variants } from '@/modules/catalogue/schema';
import { ledgerEntries, lotLevels, lots, stockItems, stockLevels } from '@/modules/inventory/schema';
import { ADJUST_KINDS } from '@/modules/inventory/service';
import { approvalRequests } from '@/modules/approvals/schema';
import { REASONS } from '@/modules/approvals/service';
import { adjustStockAction, requestStockAdjustAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../data';
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Stock item') };
}

type Params = { location?: string; ok?: string; error?: string };

export default async function StockItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'stock.view')) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const locations = await listLocations(orgId);
  const locationId = Number(sp.location) || locations[0]?.id;

  const [[item], levels, lotRows, history] = await Promise.all([
    withOrg((tx) => tx.select({ si: stockItems, v: variants, p: products, expiryRequired: categories.expiryRequired })
      .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
      .leftJoin(categories, eq(categories.id, products.categoryId)).where(eq(stockItems.id, id)), orgId),
    withOrg((tx) => tx.select().from(stockLevels).where(eq(stockLevels.stockItemId, id)), orgId),
    withOrg((tx) => tx.select({ lot: lots, ll: lotLevels }).from(lots).leftJoin(lotLevels, and(eq(lotLevels.lotId, lots.id), eq(lotLevels.locationId, locationId)))
      .where(eq(lots.stockItemId, id)).orderBy(sql`${lots.expiresOn} is null, ${lots.expiresOn} asc`, asc(lots.id)), orgId),
    withOrg((tx) => tx.select({ e: ledgerEntries, who: staff.name, lot: lots.code }).from(ledgerEntries).leftJoin(staff, eq(staff.id, ledgerEntries.staffId)).leftJoin(lots, eq(lots.id, ledgerEntries.lotId))
      .where(eq(ledgerEntries.stockItemId, id)).orderBy(desc(ledgerEntries.id)).limit(25), orgId),
  ]);
  if (!item) notFound();
  const level = levels.find((l) => l.locationId === locationId);
  const adjust = decide(s.actor, 'stock.adjust', { locationId }).outcome;
  const locCode = new Map(locations.map((l) => [l.id, l.code]));
  // This person's open stock-change requests for the item: waiting, or approved and ready to apply
  const mine = adjust === 'approval' ? await withOrg((tx) => tx.select().from(approvalRequests).where(and(eq(approvalRequests.type, 'stock_adjust'), eq(approvalRequests.refType, 'stock_item'), eq(approvalRequests.refId, String(id)),
    eq(approvalRequests.requestedBy, s.actor.staffId), inArray(approvalRequests.status, ['pending', 'approved', 'approved_with_changes']))).orderBy(desc(approvalRequests.id)), orgId) : [];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <p><a className="adm-back" href={`/admin/inventory?location=${locationId}`}>{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{item.p.title}</h1>
          <div className="adm-sub">{item.v.title} · <code>{item.v.sku || tr('no SKU')}</code>{item.v.barcode && <> · {tr('barcode {code}', { code: item.v.barcode })}</>} · <a href={`/admin/products/${item.p.id}`}>{tr('Product')}</a></div>
        </div>
        <form className="adm-row">
          <select name="location" defaultValue={String(locationId)} aria-label={tr('Location')}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
          </select>
          <button className="adm-btn ghost small">{tr('Show')}</button>
        </form>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-stats" style={{ marginBottom: 24, gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        {(['available', 'committed', 'damaged', 'onHold', 'incoming'] as const).map((k) => (
          <div key={k} className="adm-stat-card" style={{ minHeight: 0 }}>
            <span>{{ available: tr('Available'), committed: tr('Committed'), damaged: tr('Damaged'), onHold: tr('On hold'), incoming: tr('Incoming') }[k]}</span>
            <b className={(level?.[k] ?? 0) < 0 ? 'adm-neg' : undefined}>{(level?.[k] ?? 0).toLocaleString()}</b>
          </div>
        ))}
      </div>

      <div className="adm-two">
        <section>
          <h2 style={{ marginTop: 0 }}>{tr('Lots at {location}', { location: locCode.get(locationId) ?? '' })}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Lot')}</th><th>{tr('Expires')}</th><th className="adm-num">{tr('Available')}</th><th className="adm-num">{tr('Committed')}</th><th className="adm-num">{tr('Damaged')}</th><th className="adm-num">{tr('On hold')}</th><th /></tr></thead>
              <tbody>
                {lotRows.map(({ lot, ll }) => (
                  <tr key={lot.id}>
                    <td><code>{lot.code}</code>{lot.supplierLot && <div className="adm-sub">{tr('Supplier {lot}', { lot: lot.supplierLot })}</div>}</td>
                    <td>{lot.expiresOn ? <span className={lot.expiresOn < today ? 'adm-neg' : undefined}>{fmtDay(lot.expiresOn, tr.lang)}</span> : '—'}</td>
                    <td className="adm-num">{ll?.available ?? 0}</td><td className="adm-num">{ll?.committed ?? 0}</td><td className="adm-num">{ll?.damaged ?? 0}</td><td className="adm-num">{ll?.onHold ?? 0}</td>
                    <td><a href={`/admin/labels?item=${id}&lot=${lot.id}&qty=${Math.max(1, ll?.available ?? 1)}`} target="_blank" rel="noopener">{tr('Labels')}</a></td>
                  </tr>
                ))}
                {!lotRows.length && <EmptyRows cols={7}>{tr('No lots yet. Stock arrives by receiving, a stock count or a correction, each with its lot.')}</EmptyRows>}
              </tbody>
            </table>
          </div>

          <h2>{tr('History')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('When')}</th><th>{tr('Reason')}</th><th>{tr('State')}</th><th className="adm-num">{tr('Change')}</th><th className="adm-num">{tr('After')}</th><th>{tr('Lot')}</th><th>{tr('By')}</th></tr></thead>
              <tbody>
                {history.map(({ e, who, lot }) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.createdAt, tr.lang)}<div className="adm-sub">{locCode.get(e.locationId)}</div></td>
                    <td><code>{e.reason}</code>{e.refId && <div className="adm-sub">{e.refId}</div>}{e.note && <div className="adm-sub">{e.note}</div>}</td>
                    <td>{statusLabel(tr, e.state)}</td>
                    <td className={`adm-num ${e.delta < 0 ? 'adm-neg' : 'adm-pos'}`}>{e.delta > 0 ? '+' : ''}{e.delta}</td>
                    <td className="adm-num">{e.qtyAfter}</td>
                    <td><code>{lot ?? ''}</code></td>
                    <td>{who ?? '—'}</td>
                  </tr>
                ))}
                {!history.length && <EmptyRows cols={7}>{tr('No movements yet.')}</EmptyRows>}
              </tbody>
            </table>
          </div>
          <p><a href={`/admin/inventory/ledger?item=${id}`}>{tr('Full history')}</a></p>
        </section>

        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Change stock')}</h2>
          {adjust === 'deny' && <p className="adm-muted">{tr('Your role can view stock but not change it.')}</p>}
          {adjust === 'approval' && <p className="adm-sub">{tr('Your role needs a Manager’s approval to change stock. Fill in the change and ask; once it is approved, apply it here.')}</p>}
          {mine.map((r) => {
            const a = r.details as { kind: keyof typeof ADJUST_KINDS; quantity: number; locationId: number };
            const ready = r.status === 'approved' || r.status === 'approved_with_changes';
            return (
              <div key={r.id} className={`adm-msg ${ready ? 'ok' : 'info'}`}>
                {r.number}: {ADJUST_KINDS[a.kind] ? tr.msg(ADJUST_KINDS[a.kind].label) : a.kind}, {tr('{n} at {location}', { n: a.quantity, location: locCode.get(a.locationId) ?? '' })} · {statusLabel(tr, r.status)}
                {ready && (
                  <form action={adjustStockAction} style={{ marginTop: 8 }}>
                    <input type="hidden" name="stockItemId" value={id} /><input type="hidden" name="locationId" value={a.locationId} /><input type="hidden" name="kind" value={a.kind} />
                    <input type="hidden" name="quantity" value={a.quantity} /><input type="hidden" name="note" value="approved" /><input type="hidden" name="approvalId" value={r.id} />
                    <input type="hidden" name="version" value={levels.find((l) => l.locationId === a.locationId)?.version ?? 0} /><input type="hidden" name="key" value={randomUUID()} />
                    <button className="adm-btn small">{tr('Apply the approved change')}</button>
                  </form>
                )}
              </div>
            );
          })}
          {adjust !== 'deny' && (
            <form className="adm-form" action={adjust === 'approval' ? requestStockAdjustAction : adjustStockAction}>
              <input type="hidden" name="stockItemId" value={id} />
              <input type="hidden" name="locationId" value={locationId} />
              <input type="hidden" name="version" value={level?.version ?? 0} />
              <input type="hidden" name="key" value={randomUUID()} />
              <label>{tr('What happened')}
                <select name="kind" required defaultValue="">
                  <option value="" disabled>{tr('Choose…')}</option>
                  {Object.entries(ADJUST_KINDS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v.label)}</option>)}
                </select>
              </label>
              <label>{tr('Quantity')} <small>{tr('For corrections, use a minus sign to remove stock.')}</small>
                <input name="quantity" type="number" step={1} required />
              </label>
              <label>{tr('Lot')}
                <select name="lotId" defaultValue={lotRows[0]?.lot.id ?? 'new'}>
                  {lotRows.map(({ lot, ll }) => <option key={lot.id} value={lot.id}>{lot.code}{lot.expiresOn ? ` · ${tr('exp {date}', { date: fmtDay(lot.expiresOn, tr.lang) })}` : ''} · {tr('{n} available', { n: ll?.available ?? 0 })}</option>)}
                  <option value="new">{tr('New lot (adding stock)')}</option>
                </select>
              </label>
              <details>
                <summary className="adm-sub" style={{ cursor: 'pointer' }}>{tr('New lot details')}</summary>
                <div className="adm-form" style={{ marginTop: 12 }}>
                  <label>{tr('Lot code')} <small>{tr('Leave blank to number it automatically (L-YYMMDD-nn).')}</small><input name="lotCode" /></label>
                  <label>{tr('Supplier batch')}<input name="supplierLot" /></label>
                  <label>{tr('Expiry date')} {item.expiryRequired && <small>{tr('Required for this category.')}</small>}<input name="expiresOn" type="date" /></label>
                </div>
              </details>
              <label>{tr('Note')} <small>{tr('Why: this goes in the history.')}</small><textarea name="note" rows={2} required /></label>
              {adjust === 'approval' && <label>{tr('Reason')}<select name="reason" required defaultValue=""><option value="" disabled>{tr('Choose…')}</option>{REASONS.stock_adjust.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>}
              <div><button className="adm-btn">{adjust === 'approval' ? tr('Ask for approval') : tr('Save change')}</button></div>
            </form>
          )}
        </aside>
      </div>
    </>
  );
}
