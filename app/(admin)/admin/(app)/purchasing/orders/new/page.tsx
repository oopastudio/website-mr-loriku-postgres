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

export default async function NewPoPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'po.draft')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [sups, locations, currencies] = await Promise.all([listSuppliers(orgId), listLocations(orgId), listCurrencies(orgId)]);
  const active = sups.filter((x) => x.active);

  return (
    <>
      <p><a className="adm-back" href="/admin/purchasing/orders">{tr('Back')}</a></p>
      <h1>{tr('New purchase order')}</h1>
      <Flash {...await searchParams} />
      {!active.length ? <p className="adm-msg info">{tr('Add a supplier first:')} <a href="/admin/purchasing/suppliers">{tr('Suppliers')}</a>.</p> : (
        <form action={createPoAction} className="adm-form">
          <label>{tr('Supplier')}
            <select name="supplierId" required>{active.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.defaultCurrency}</option>)}</select>
          </label>
          <label>{tr('Deliver to')}
            <select name="destinationId" required>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
          </label>
          <label>{tr('Currency')} <small>{tr('Leave as the supplier’s unless they quoted in another.')}</small>
            <select name="currency" defaultValue=""><option value="">{tr('Supplier’s currency')}</option>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
          </label>
          <label>{tr('Their quote or reference')} <input name="reference" /></label>
          <label>{tr('Expected on')} <input name="expectedOn" type="date" /></label>
          <label>{tr('Note')} <textarea name="note" rows={2} /></label>
          <div><button className="adm-btn">{tr('Create draft')}</button></div>
        </form>
      )}
    </>
  );
}
