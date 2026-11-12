import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { can } from '@/lib/permissions';
import { createPoAction } from '../../actions';
import { Flash, type FlashParams } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { listLocations } from '../../../data';
import { listCurrencies, listSuppliers } from '../../data';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('New purchase order') };
}

// Laid out like Shopify's purchase order: supplier | destination, a row of terms, products, then the note beside the cost summary.
export default async function NewPoPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'po.draft')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [sups, locations, currencies] = await Promise.all([listSuppliers(orgId), listLocations(orgId), listCurrencies(orgId)]);
  const active = sups.filter((x) => x.active);

  return (
    <div className="adm-po">
      <div><a className="adm-back" href="/admin/purchasing/orders">{tr('Back')}</a></div>
      <div className="adm-po-head">
        <h1>{tr('New purchase order')}</h1>
        {active.length > 0 && <div className="adm-po-actions"><button className="adm-btn" form="po-new">{tr('Create draft')}</button></div>}
      </div>
      <Flash {...await searchParams} />
      {!active.length ? <p className="adm-msg info">{tr('Add a supplier first:')} <a href="/admin/purchasing/suppliers">{tr('Suppliers')}</a>.</p> : (
        <form id="po-new" action={createPoAction} className="adm-po">
          <div className="adm-po-card adm-po-split">
            <section>
              <label>{tr('Supplier')}
                <select name="supplierId" required>{active.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.defaultCurrency}</option>)}</select>
              </label>
            </section>
            <section>
              <label>{tr('Deliver to')}
                <select name="destinationId" required>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
              </label>
            </section>
          </div>

          <div className="adm-po-card">
            <section className="adm-po-fields">
              <label>{tr('Currency')}
                <select name="currency" defaultValue=""><option value="">{tr('Supplier’s currency')}</option>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
              </label>
              <label>{tr('Expected on')} <input name="expectedOn" type="date" /></label>
              <label>{tr('Their quote or reference')} <input name="reference" /></label>
            </section>
          </div>

          <div className="adm-po-card">
            <section>
              <h2>{tr('Products')}</h2>
              <p className="adm-muted" style={{ margin: 0 }}>{tr('Create the draft, then find and add products to it. Payment terms come from the supplier.')}</p>
            </section>
          </div>

          <div className="adm-po-bottom">
            <div className="adm-po-card">
              <section>
                <h2>{tr('Additional details')}</h2>
                <label>{tr('Note')} <textarea name="note" rows={3} /></label>
              </section>
            </div>
            <div className="adm-po-card">
              <section>
                <h2>{tr('Cost summary')}</h2>
                <dl className="adm-po-sum">
                  <div><dt>{tr('Products')}</dt><dd>0</dd></div>
                  <div><dt>{tr('Freight, duty and fees')}</dt><dd>—</dd></div>
                  <div className="total"><dt>{tr('Goods')}</dt><dd>—</dd></div>
                </dl>
              </section>
            </div>
          </div>

          <div className="adm-po-foot"><button className="adm-btn">{tr('Create draft')}</button></div>
        </form>
      )}
    </div>
  );
}
