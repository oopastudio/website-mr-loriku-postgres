import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { can } from '@/lib/permissions';
import { Flash, type FlashParams } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { listLocations } from '../../../data';
import { listCurrencies, listSuppliers } from '../../data';
import { NewPoForm, type NewPoLabels } from './NewPoForm.client';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('New purchase order') };
}

// Like Shopify's: supplier then destination, products added from the catalogue, cost summary and details on the right.
export default async function NewPoPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'po.draft')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [sups, locations, currencies] = await Promise.all([listSuppliers(orgId), listLocations(orgId), listCurrencies(orgId)]);
  const active = sups.filter((x) => x.active);
  const t: NewPoLabels = {
    supplier: tr('Supplier'), selectSupplier: tr('Select supplier'), searchSuppliers: tr('Search suppliers'),
    destination: tr('Deliver to'), selectDestination: tr('Select destination'), searchLocations: tr('Search locations'), noMatches: tr('Nothing matches.'),
    products: tr('Products'), supplierSku: tr('Supplier SKU'), qty: tr('Qty'), cost: tr('Cost ({currency})'), total: tr('Total'), remove: tr('Remove'),
    searchToAdd: tr('Search products to add'), addProducts: tr('Add products'), searchProducts: tr('Search by name, SKU or barcode'), available: tr('Available'),
    selected: tr('{n} variants selected'), cancel: tr('Cancel'), addToPo: tr('Add to purchase order'), close: tr('Close'),
    noProducts: tr('No stocked product matches.'), loading: tr('Loading…'),
    costSummary: tr('Cost summary'), orderDetails: tr('Order details'), variantsItems: tr('{v} variants ({n} items)'),
    poDetails: tr('Purchase order details'), expectedOn: tr('Expected on'), reference: tr('Their quote or reference'), note: tr('Note to supplier'),
    terms: tr('Terms'), termsDays: tr('{n} days'), currency: tr('Currency'), createDraft: tr('Create purchase order'),
    needSupplier: tr('Choose a supplier first.'), needDestination: tr('Choose where the goods are delivered.'),
  };

  return (
    <div className="adm-po">
      <div><a className="adm-back" href="/staff/purchasing/orders">{tr('Back')}</a></div>
      <div className="adm-po-head">
        <h1>{tr('New purchase order')}</h1>
        {active.length > 0 && <div className="adm-po-actions"><button className="adm-btn" form="po-new">{tr('Create purchase order')}</button></div>}
      </div>
      <Flash {...await searchParams} />
      {!active.length ? <p className="adm-msg info">{tr('Add a supplier first:')} <a href="/staff/purchasing/suppliers">{tr('Suppliers')}</a>.</p> : (
        <NewPoForm
          suppliers={active.map((x) => ({ id: x.id, name: x.name, currency: x.defaultCurrency, termsDays: x.termsDays }))}
          locations={locations.map((l) => ({ id: l.id, code: l.code, name: l.name }))}
          currencies={currencies.map((c) => c.code)}
          t={t}
          formKey={randomUUID()}
        />
      )}
    </div>
  );
}
