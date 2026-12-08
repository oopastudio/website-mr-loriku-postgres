import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { notFound } from 'next/navigation';
import { and, asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { bySize, FIND_LIMIT, itemMatch } from '@/modules/catalogue/search';
import { staff } from '@/modules/identity/schema';
import { lotLevels, lots, stockCountLines, stockCounts, stockItems } from '@/modules/inventory/schema';
import { decideCountAction, discardCountAction, removeCountLineAction, setCountLineAction, submitCountAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../../data';
import { canCounts } from '../../../access';
import { FindMore } from '../../../FindMore';
import { EmptyRows } from '../../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Stock count') };
}
const PILL: Record<string, string> = { open: '', submitted: 'warn', approved: 'ok', rejected: 'bad', discarded: '' };

type Params = { find?: string; ok?: string; error?: string };

export default async function CountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const s = await requireStaff();
  if (!canCounts(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [[count], locations] = await Promise.all([
    withOrg((tx) => tx.select({ c: stockCounts, by: staff.name, decider: sql<string | null>`(select name from staff d where d.id = ${stockCounts.decidedBy})` }).from(stockCounts).leftJoin(staff, eq(staff.id, stockCounts.submittedBy)).where(eq(stockCounts.id, id)), orgId),
    listLocations(orgId),
  ]);
  if (!count) notFound();
  const c = count.c;
  const lines = await withOrg((tx) => tx.select({
    l: stockCountLines, lot: lots.code, expires: lots.expiresOn, sku: variants.sku, variant: variants.title, product: products.title,
    current: sql<number>`coalesce(${lotLevels.available}, 0)`.mapWith(Number),
  }).from(stockCountLines).innerJoin(lots, eq(lots.id, stockCountLines.lotId)).innerJoin(stockItems, eq(stockItems.id, stockCountLines.stockItemId))
    .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(lotLevels, and(eq(lotLevels.lotId, stockCountLines.lotId), eq(lotLevels.locationId, c.locationId)))
    .where(eq(stockCountLines.countId, id)).orderBy(asc(products.title), asc(variants.position)), orgId);

  // Item finder for adding lines (by SKU, barcode or name)
  const found = sp.find?.trim() && c.status === 'open'
    ? bySize(await withOrg((tx) => tx.select({ id: stockItems.id, sku: variants.sku, variant: variants.title, product: products.title })
        .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
        .where(and(eq(stockItems.tracked, true), itemMatch(sp.find!))).orderBy(asc(products.title), asc(variants.position)).limit(FIND_LIMIT), orgId))
    : [];
  const foundLots = found.length
    ? await withOrg((tx) => tx.select({ id: lots.id, item: lots.stockItemId, code: lots.code, expires: lots.expiresOn }).from(lots).where(sql`${lots.stockItemId} in ${found.map((f) => f.id)}`), orgId)
    : [];

  const canCount = can(s.actor, 'stock.count.submit', { locationId: c.locationId });
  const canApprove = can(s.actor, 'stock.count.approve', { locationId: c.locationId }) && c.submittedBy !== s.staff.id;
  const loc = locations.find((l) => l.id === c.locationId);
  const diffOf = (counted: number, base: number) => counted - base;

  return (
    <>
      <p><a className="adm-back" href="/staff/inventory/counts">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{c.number}</h1>
          <div className="adm-sub">{loc?.code} · {loc?.name}{c.note && ` · ${c.note}`}</div>
        </div>
        <span className={`adm-pill ${PILL[c.status]}`}>{tr.msg(c.status)}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {c.status === 'submitted' && <p className="adm-msg info">{tr('Submitted by {name} on {date}.', { name: count.by ?? '', date: fmtDate(c.submittedAt, tr.lang) })} {canApprove ? tr('Check the differences, then approve or reject.') : c.submittedBy === s.staff.id ? tr('A Manager or the Owner approves it; nobody approves their own count.') : tr('Waiting for a Manager or the Owner.')}</p>}
      {c.status === 'approved' && <p className="adm-msg ok">{tr('Approved by {name} on {date}.', { name: count.decider ?? '', date: fmtDate(c.decidedAt, tr.lang) })} {c.ledgerGroupId ? <>{tr('Differences posted to')} <a href={`/staff/inventory/ledger?location=${c.locationId}&reason=count`}>{tr('stock history')}</a>.</> : tr('No differences.')}</p>}
      {c.status === 'discarded' && <p className="adm-msg info">{tr('Discarded on {date}. Stock was not changed.', { date: fmtDate(c.decidedAt, tr.lang) })}</p>}
      {c.status !== 'open' && c.status !== 'rejected' && c.status !== 'discarded' && <p className="adm-sub">{tr('Only the difference is posted: sales and other moves after an item was counted are kept, so “Now” can differ from “Counted”.')}</p>}
      {c.status === 'rejected' && <p className="adm-msg bad">{tr('Rejected by {name} on {date}', { name: count.decider ?? '', date: fmtDate(c.decidedAt, tr.lang) })}{c.decisionNote && `: ${c.decisionNote}`}. {tr('Stock was not changed.')}</p>}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Item')}</th><th>{tr('Lot')}</th><th className="adm-num">{tr('In system when counted')}</th><th className="adm-num">{tr('Counted')}</th><th className="adm-num">{tr('Difference')}</th><th className="adm-num">{tr('Now')}</th><th /></tr></thead>
          <tbody>
            {lines.map(({ l, lot, expires, sku, variant, product, current }) => {
              // Expected is taken when the line is counted (29 Nov test, R2-M2); "Now" shows moves since
              const base = l.expected ?? current;
              const d = diffOf(l.counted, base);
              return (
                <tr key={l.id}>
                  <td>{product}<div className="adm-sub">{variant} · {sku}</div></td>
                  <td><code>{lot}</code>{expires && <div className="adm-sub">{tr('exp {date}', { date: expires })}</div>}</td>
                  <td className="adm-num">{base}</td>
                  <td className="adm-num"><b>{l.counted}</b></td>
                  <td className={`adm-num ${d < 0 ? 'adm-neg' : d > 0 ? 'adm-pos' : ''}`}>{d > 0 ? '+' : ''}{d}</td>
                  <td className="adm-num">{current}{c.status === 'submitted' && current + d < 0 && <div className="adm-sub adm-neg">{tr('Sold since counting: count again')}</div>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {c.status === 'open' && canCount && (
                      <form action={removeCountLineAction} className="adm-inline">
                        <input type="hidden" name="countId" value={id} /><input type="hidden" name="lineId" value={l.id} />
                        <button className="adm-btn ghost small">{tr('Remove')}</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!lines.length && <EmptyRows cols={7}>{tr('Nothing counted yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {c.status === 'open' && canCount && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Add a counted item')}</h2>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <input className="grow" name="find" placeholder={tr('Scan a barcode, or type a SKU or name')} defaultValue={sp.find} autoFocus />
            <button className="adm-btn ghost">{tr('Find')}</button>
          </form>
          {found.map((f) => (
            <form key={f.id} action={setCountLineAction} className="adm-filters" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="countId" value={id} />
              <input type="hidden" name="stockItemId" value={f.id} />
              <div className="grow"><b>{f.product}</b><div className="adm-sub">{f.variant} · {f.sku}</div></div>
              <select name="lotId" defaultValue={foundLots.find((l) => l.item === f.id)?.id ?? 'new'} aria-label={tr('Lot')}>
                {foundLots.filter((l) => l.item === f.id).map((l) => <option key={l.id} value={l.id}>{l.code}{l.expires ? ` · ${tr('exp {date}', { date: fmtDay(l.expires, tr.lang) })}` : ''}</option>)}
                <option value="new">{tr('New lot')}</option>
              </select>
              <input name="lotCode" placeholder={tr('New lot code (optional)')} style={{ minWidth: 150 }} aria-label={tr('New lot code')} />
              <input name="expiresOn" type="date" aria-label={tr('Expiry for a new lot')} style={{ minWidth: 140 }} />
              <label className="adm-row" style={{ gap: 6, minHeight: 44 }}><input type="checkbox" name="expiredOk" value="1" /> {tr('It has expired')}</label>
              <input name="counted" type="number" min={0} step={1} placeholder={tr('Counted')} required style={{ minWidth: 100, width: 100 }} aria-label={tr('Counted')} />
              <button className="adm-btn">{tr('Save')}</button>
            </form>
          ))}
          {sp.find && !found.length && <p className="adm-muted">{tr('No stocked item matches “{find}”.', { find: sp.find })}</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}

      <div className="adm-row" style={{ marginTop: 24 }}>
        {c.status === 'open' && canCount && lines.length > 0 && (
          <form action={submitCountAction}><input type="hidden" name="countId" value={id} /><button className="adm-btn">{tr('Submit for approval')}</button></form>
        )}
        {/* An open count started by mistake can go (QA loop 2026-12-03, L1 O-29) */}
        {c.status === 'open' && canCount && (
          <form action={discardCountAction}><input type="hidden" name="countId" value={id} /><button className="adm-btn ghost">{tr('Discard this count')}</button></form>
        )}
        {c.status === 'submitted' && canApprove && (
          <>
            <form action={decideCountAction}><input type="hidden" name="countId" value={id} /><input type="hidden" name="decision" value="approve" /><button className="adm-btn">{tr('Approve and update stock')}</button></form>
            <form action={decideCountAction} className="adm-row">
              <input type="hidden" name="countId" value={id} /><input type="hidden" name="decision" value="reject" />
              <input name="note" placeholder={tr('Why it’s rejected')} style={{ width: 240 }} aria-label={tr('Reason for rejecting')} />
              <button className="adm-btn danger">{tr('Reject')}</button>
            </form>
          </>
        )}
      </div>
    </>
  );
}
