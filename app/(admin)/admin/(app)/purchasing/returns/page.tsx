import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { canBills } from '../../access';
import { desc, eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { lots } from '@/modules/inventory/schema';
import { diliDay } from '@/modules/platform/fx';
import { RTS_REASONS } from '@/modules/purchasing/payables';
import { returnsToSupplier, rtsLines, supplierBills, suppliers } from '@/modules/purchasing/schema';
import { createRtsAction, rtsStepAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../data';
import { canPurchasing, findReturnLots, itemNames, listCurrencies, listSuppliers } from '../data';
import { FindMore } from '../../FindMore';
import { EmptyRows } from '../../EmptyRows';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Returns to supplier') };
}
const PILL: Record<string, string> = { on_hold: 'warn', sent: 'lim', credited: 'ok', cancelled: '' };

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ location?: string; find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [locations, sups, currencies] = await Promise.all([listLocations(orgId), listSuppliers(orgId), listCurrencies(orgId)]);
  const locationId = Number(sp.location) || locations[0]?.id || 0;
  const [data, found] = await Promise.all([
    withOrg(async (tx) => {
      const rows = await tx.select({ r: returnsToSupplier, supplier: suppliers.name, currency: suppliers.defaultCurrency, credit: supplierBills.number }).from(returnsToSupplier)
        .innerJoin(suppliers, eq(suppliers.id, returnsToSupplier.supplierId)).leftJoin(supplierBills, eq(supplierBills.id, returnsToSupplier.creditBillId))
        .orderBy(desc(returnsToSupplier.id)).limit(100);
      const lines = rows.length ? await tx.select({ l: rtsLines, lot: lots.code }).from(rtsLines).innerJoin(lots, eq(lots.id, rtsLines.lotId)).where(inArray(rtsLines.rtsId, rows.map((x) => x.r.id))) : [];
      return { rows, lines, names: await itemNames(tx, lines.map((x) => x.l.stockItemId)) };
    }, orgId),
    findReturnLots(orgId, locationId, sp.find),
  ]);
  const { rows, lines, names } = data;
  const canMove = can(s.actor, 'transfer.create');
  const canCredit = can(s.actor, 'supplier.bill_pay');
  const loc = new Map(locations.map((l) => [l.id, l.code]));

  return (
    <>
      <h1>{tr('Returns to supplier')}</h1>
      <p className="adm-muted">{tr('Faulty, damaged or wrong goods going back. Units are put on hold when the return is created, leave stock when it is sent, and the supplier’s credit note closes it.')}</p>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Supplier')}</th><th>{tr('From')}</th><th>{tr('Items')}</th><th>{tr('Reason')}</th><th>{tr('Created')}</th><th>{tr('Status')}</th><th /></tr></thead>
          <tbody>
            {rows.map(({ r, supplier, currency, credit }) => (
              <tr key={r.id}>
                <td>{r.number}</td>
                <td>{supplier}</td>
                <td>{loc.get(r.locationId)}</td>
                <td>{lines.filter((x) => x.l.rtsId === r.id).map(({ l, lot }) => { const n = names.get(l.stockItemId); return <div key={l.id}>{l.quantity} × {n?.product} <span className="adm-sub">{n?.variant} · {lot}</span></div>; })}</td>
                <td className="adm-wrap">{tr.msg(RTS_REASONS[r.reason as keyof typeof RTS_REASONS] ?? r.reason)}{r.note && <div className="adm-sub">{r.note}</div>}</td>
                <td>{fmtDate(r.createdAt, tr.lang)}</td>
                <td><span className={`adm-pill ${PILL[r.status] ?? ''}`}>{statusLabel(tr, r.status)}</span>{credit && r.creditBillId && <div className="adm-sub">{canBills(s.actor) ? <a href={`/admin/purchasing/bills/${r.creditBillId}`}>{credit}</a> : credit}</div>}</td>
                <td>
                  {r.status === 'on_hold' && canMove && (
                    <div className="adm-row">
                      <form action={rtsStepAction}><input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="send" /><button className="adm-btn small">{tr('Mark as sent')}</button></form>
                      <form action={rtsStepAction}><input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="cancel" /><button className="adm-btn ghost small">{tr('Cancel')}</button></form>
                    </div>
                  )}
                  {r.status === 'sent' && !canCredit && <span className="adm-sub">{tr('Waiting for the supplier’s credit note. The Owner or Accountant records it here when it arrives.')}</span>}{/* QA loop 2026-12-03, L1 O-26 */}
                  {r.status === 'sent' && canCredit && <div className="adm-sub" style={{ marginBottom: 4 }}>{tr('When the supplier’s credit note arrives, record it here.')}</div>}
                  {r.status === 'sent' && canCredit && (
                    <form action={rtsStepAction} className="adm-row">
                      <input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="credit" />
                      <input name="supplierRef" required placeholder={tr('Credit note no.')} aria-label={tr('Supplier credit note number')} style={{ width: 130 }} />
                      <input name="billDate" type="date" required max={diliDay()} defaultValue={diliDay()} aria-label={tr('Credit note date')} style={{ width: 150 }} />
                      <input name="amount" inputMode="decimal" required placeholder={tr('Amount')} aria-label={tr('Credit amount')} style={{ width: 100 }} />
                      <select name="currency" defaultValue={currency} aria-label={tr('Currency')}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
                      <button className="adm-btn small">{tr('Record credit')}</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={8}>{tr('No returns yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {canMove && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Start a return')}</h2>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <label>{tr('From')}
              <select name="location" defaultValue={locationId}>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
            </label>
            <label className="grow">{tr('Item or lot')} <input name="find" placeholder={tr('Scan a barcode, or type a SKU, name or lot')} defaultValue={sp.find} /></label>
            <button className="adm-btn ghost">{tr('Find')}</button>
          </form>
          {found.length > 0 && (
            <form action={createRtsAction}>
              <input type="hidden" name="locationId" value={locationId} />
              <input type="hidden" name="key" value={randomUUID()} />{/* a double-click creates one return (QA loop 2026-12-03, O2-8) */}
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>{tr('Item')}</th><th>{tr('Lot')}</th><th>{tr('Return from available')}</th><th>{tr('Return damaged')}</th></tr></thead>
                  <tbody>
                    {/* Damaged units can go back too (QA loop 2026-12-03, L1 O-4) */}
                    {found.map((f) => (
                      <tr key={f.lotId}>
                        <td>{f.product}<div className="adm-sub">{f.variant} · {f.sku}</div><input type="hidden" name="lotId" value={f.lotId} /></td>
                        <td><code>{f.code}</code>{f.expires && <div className="adm-sub">{tr('exp {date}', { date: fmtDay(f.expires, tr.lang) })}</div>}</td>
                        <td>{f.available > 0 ? <input name={`qty_${f.lotId}`} type="number" min={0} max={f.available} defaultValue={0} aria-label={tr('Quantity to return from available')} style={{ width: 90 }} /> : <span className="adm-muted">—</span>}<div className="adm-sub">{tr('{n} available', { n: f.available })}</div></td>
                        <td>{f.damaged > 0 ? <input name={`dmg_${f.lotId}`} type="number" min={0} max={f.damaged} defaultValue={f.available > 0 ? 0 : f.damaged} aria-label={tr('Damaged quantity to return')} style={{ width: 90 }} /> : <span className="adm-muted">—</span>}<div className="adm-sub">{tr('{n} damaged', { n: f.damaged })}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="adm-filters" style={{ marginTop: 12 }}>
                <label>{tr('Supplier')} <select name="supplierId" defaultValue={found.find((f) => f.supplierId)?.supplierId ?? undefined}>{sups.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>{/* the lot's supplier first (QA loop 2026-12-03, L1 O-26) */}
                <label>{tr('Reason')} <select name="reason" defaultValue={found.some((f) => f.damaged > 0 && f.available === 0) ? 'faulty' : undefined}>{Object.entries(RTS_REASONS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select></label>
                <label className="grow">{tr('Note')} <input name="note" placeholder={tr('What’s wrong with them')} /></label>
                <button className="adm-btn">{tr('Create return')}</button>
              </div>
            </form>
          )}
          {sp.find && !found.length && <p className="adm-muted">{tr('Nothing available or damaged at {location} matches “{find}”.', { location: loc.get(locationId) ?? '', find: sp.find })}</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}
    </>
  );
}
