import type { Metadata } from 'next';
import { eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { suppliers } from '@/modules/purchasing/schema';
import { poWithLines } from '@/modules/purchasing/service';
import { createBillAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { itemNames, listCurrencies, plain } from '../../data';

export const metadata: Metadata = { title: 'Record a bill' };

export default async function NewBillPage({ searchParams }: { searchParams: Promise<{ po?: string; supplier?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'supplier.bill_pay')) return <NotAllowed />;
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const poId = Number(sp.po) || null;
  const data = await withOrg(async (tx) => {
    const d = poId ? await poWithLines(tx, poId) : null;
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d?.po.supplierId ?? (Number(sp.supplier) || 0)));
    return { d, sup, names: await itemNames(tx, d?.lines.map((l) => l.stockItemId) ?? []) };
  }, orgId);
  const currencies = await listCurrencies(orgId);
  const { d, sup, names } = data;
  if (!sup) return <><h1>Record a bill</h1><p className="adm-msg bad">Choose a supplier or purchase order first.</p></>;
  const cur = d?.po.currency ?? sup.defaultCurrency;

  return (
    <>
      <p><a href={d ? `/admin/purchasing/orders/${d.po.id}` : '/admin/purchasing/bills'}>← {d ? d.po.number : 'Supplier bills'}</a></p>
      <h1>Bill from {sup.name}</h1>
      <Flash ok={sp.ok} error={sp.error} />
      <form action={createBillAction}>
        <input type="hidden" name="supplierId" value={sup.id} />
        {d && <input type="hidden" name="poId" value={d.po.id} />}
        <div className="adm-filters">
          <label>Their invoice number <input name="supplierRef" required /></label>
          <label>Bill date <input name="billDate" type="date" required max={diliDay()} defaultValue={diliDay()} /></label>
          {d ? <label>Currency <input value={cur} readOnly style={{ width: 80 }} /></label> : (
            <label>Currency <select name="currency" defaultValue={cur}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select></label>
          )}
        </div>
        {d && (
          <>
            <h2>Lines as billed</h2>
            <p className="adm-muted">Filled in from what was received. Change them to what the invoice says; differences from the order are flagged.</p>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>Item</th><th className="adm-num">Ordered</th><th className="adm-num">Received</th><th>Billed quantity</th><th>Unit price ({cur})</th></tr></thead>
                <tbody>
                  {d.lines.map((l) => { const n = names.get(l.stockItemId); return (
                    <tr key={l.id}>
                      <td>{n?.product}<div className="adm-sub">{n?.variant}</div><input type="hidden" name="poLineId" value={l.id} /></td>
                      <td className="adm-num">{l.quantity}</td>
                      <td className="adm-num">{l.accepted}</td>
                      <td><input name={`qty_${l.id}`} type="number" min={0} defaultValue={l.accepted} aria-label="Billed quantity" style={{ width: 100 }} /></td>
                      <td><input name={`cost_${l.id}`} inputMode="decimal" defaultValue={plain(l.unitCost)} aria-label="Billed unit price" style={{ width: 120 }} /></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <h2>{d ? 'Anything else on the invoice' : 'What the bill is for'}</h2>
        <div className="adm-filters">
          <label className="grow">Description <input name="desc" placeholder={d ? 'An item not on the order' : 'e.g. Shop fittings'} /></label>
          <label>Quantity <input name="descQty" type="number" min={1} defaultValue={1} style={{ width: 90 }} /></label>
          <label>Unit price <input name="descCost" inputMode="decimal" style={{ width: 120 }} /></label>
        </div>
        <div className="adm-filters">
          <label className="grow">Freight or fees on this invoice <input name="extraDesc" placeholder="e.g. Freight" /></label>
          <label>Amount <input name="extraAmount" inputMode="decimal" style={{ width: 120 }} /></label>
        </div>
        <button className="adm-btn" style={{ marginTop: 16 }}>Record bill</button>
      </form>
    </>
  );
}
