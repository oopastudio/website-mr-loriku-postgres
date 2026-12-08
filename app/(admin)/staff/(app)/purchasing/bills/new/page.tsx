import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { suppliers } from '@/modules/purchasing/schema';
import { poWithLines } from '@/modules/purchasing/service';
import { billedSoFar } from '@/modules/purchasing/payables';
import { createBillAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { itemNames, listCurrencies, plain } from '../../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Record a bill') };
}

export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ po?: string; supplier?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'supplier.bill_pay')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const poId = Number(sp.po) || null;
  const data = await withOrg(async (tx) => {
    const d = poId ? await poWithLines(tx, poId) : null;
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d?.po.supplierId ?? (Number(sp.supplier) || 0)));
    return { d, sup, billed: d ? await billedSoFar(tx, d.po.id) : new Map<number, number>(), names: await itemNames(tx, d?.lines.map((l) => l.stockItemId) ?? []) };
  }, orgId);
  const currencies = await listCurrencies(orgId);
  const { d, sup, names, billed } = data;
  // Filled in with what was received and not billed yet (QA loop 2026-12-03, L1 O-5)
  const unbilled = (l: { id: number; accepted: number }) => Math.max(0, l.accepted - (billed.get(l.id) ?? 0));
  const anyBilled = billed.size > 0;
  // A way on from here: the supplier picker lives on the Bills list (QA loop 2026-12-03, L1 F-21)
  if (!sup) return <><h1>{tr('Record a bill')}</h1><Flash ok={sp.ok} error={sp.error} /><p className="adm-msg bad">{tr('Choose a supplier or purchase order first.')}</p><p><a className="adm-btn" href="/staff/purchasing/bills">{tr('Choose a supplier on the Bills page')}</a></p></>;
  const cur = d?.po.currency ?? sup.defaultCurrency;

  return (
    <>
      <p><a className="adm-back" href={d ? `/staff/purchasing/orders/${d.po.id}` : '/staff/purchasing/bills'}>{tr('Back')}</a></p>
      <h1>{tr('Bill from {name}', { name: sup.name })}</h1>
      <Flash ok={sp.ok} error={sp.error} />
      <form action={createBillAction}>
        <input type="hidden" name="supplierId" value={sup.id} /><input type="hidden" name="key" value={randomUUID()} />{/* a double-click records one bill (QA loop 2026-12-03, L1 O-11) */}
        {d && <input type="hidden" name="poId" value={d.po.id} />}
        <div className="adm-filters">
          <label>{tr('Their invoice number')} <input name="supplierRef" required /></label>
          <label>{tr('Bill date')} <input name="billDate" type="date" required max={diliDay()} defaultValue={diliDay()} /></label>
          {d ? <label>{tr('Currency')} <input value={cur} readOnly style={{ width: 80 }} /></label> : (
            <label>{tr('Currency')} <select name="currency" defaultValue={cur}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select></label>
          )}
        </div>
        {d && (
          <>
            <h2>{tr('Lines as billed')}</h2>
            <p className="adm-muted">{anyBilled ? tr('Filled in with what was received and not billed yet. Change them to what the invoice says; differences from the order are flagged.') : tr('Filled in from what was received. Change them to what the invoice says; differences from the order are flagged.')}</p>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Ordered')}</th><th className="adm-num">{tr('Received')}</th>{anyBilled && <th className="adm-num">{tr('Already billed')}</th>}<th>{tr('Billed quantity')}</th><th>{tr('Unit price ({currency})', { currency: cur })}</th></tr></thead>
                <tbody>
                  {d.lines.map((l) => { const n = names.get(l.stockItemId); return (
                    <tr key={l.id}>
                      <td>{n?.product}<div className="adm-sub">{n?.variant}</div><input type="hidden" name="poLineId" value={l.id} /></td>
                      <td className="adm-num">{l.quantity}</td>
                      <td className="adm-num">{l.accepted}</td>
                      {anyBilled && <td className="adm-num">{billed.get(l.id) ?? 0}</td>}
                      <td><input name={`qty_${l.id}`} type="number" min={0} defaultValue={unbilled(l)} aria-label={tr('Billed quantity')} style={{ width: 100 }} /></td>
                      <td><input name={`cost_${l.id}`} inputMode="decimal" defaultValue={plain(l.unitCost)} aria-label={tr('Billed unit price')} style={{ width: 120 }} /></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <h2>{d ? tr('Anything else on the invoice') : tr('What the bill is for')}</h2>
        <div className="adm-filters">
          <label className="grow">{tr('Description')} <input name="desc" placeholder={d ? tr('An item not on the order') : tr('e.g. Shop fittings')} /></label>
          <label>{tr('Quantity')} <input name="descQty" type="number" min={1} defaultValue={1} style={{ width: 90 }} /></label>
          <label>{tr('Unit price')} <input name="descCost" inputMode="decimal" style={{ width: 120 }} /></label>
        </div>
        <div className="adm-filters">
          <label className="grow">{tr('Freight or fees on this invoice')} <input name="extraDesc" placeholder={tr('e.g. Freight')} /></label>
          <label>{tr('Amount')} <input name="extraAmount" inputMode="decimal" style={{ width: 120 }} /></label>
        </div>
        <button className="adm-btn" style={{ marginTop: 16 }}>{tr('Record bill')}</button>
      </form>
    </>
  );
}
