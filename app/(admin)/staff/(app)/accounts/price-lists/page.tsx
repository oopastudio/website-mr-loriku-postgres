import type { Metadata } from 'next';
import { asc, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { priceListItems, priceLists } from '@/modules/portal/schema';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { createPriceListAction } from './actions';
import { KIND_LABEL } from './data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Price lists') };
}

export default async function PriceListsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'pricelist.manage')) return <NotAllowed />;
  const rows = await withOrg((tx) => tx.select({
    p: priceLists,
    items: sql<number>`(select count(*) from ${priceListItems} where ${priceListItems.priceListId} = ${priceLists.id})`.mapWith(Number),
    accounts: sql<number>`(select count(*) from ${companies} where ${companies.priceListId} = ${priceLists.id})`.mapWith(Number),
  }).from(priceLists).orderBy(asc(priceLists.name)), s.actor.organisationId);
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/staff/accounts">{tr('Back')}</a></p>
      <h1>{tr('Price lists')}</h1>
      <p className="adm-muted">{tr('Special prices for businesses and resellers. An account on a list pays the list price for an item, with lower prices from a minimum quantity if you set them; items not on the list are at the normal price.')}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Name')}</th><th>{tr('For')}</th><th className="adm-num">{tr('Prices')}</th><th className="adm-num">{tr('Accounts')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ p, items, accounts }) => (
              <tr key={p.id}>
                <td><a href={`/staff/accounts/price-lists/${p.id}`}>{p.name}</a></td>
                <td>{tr.msg(KIND_LABEL[p.kind] ?? p.kind)}</td>
                <td className="adm-num">{items}</td>
                <td className="adm-num">{accounts}</td>
                <td><span className={`adm-pill ${p.active ? 'ok' : ''}`}>{p.active ? tr('active') : tr('off')}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={5}>{tr('No price lists yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Add a price list')}</h2>
        <form action={createPriceListAction} className="adm-filters" style={{ marginBottom: 0 }}>
          <label className="grow">{tr('Name')} <input name="name" required /></label>
          <label>{tr('For')} <select name="kind" defaultValue="company">{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select></label>
          <button className="adm-btn">{tr('Add price list')}</button>
        </form>
      </section>
    </>
  );
}
