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

export const metadata: Metadata = { title: 'Price lists' };

export default async function PriceListsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'pricelist.manage')) return <NotAllowed />;
  const rows = await withOrg((tx) => tx.select({
    p: priceLists,
    items: sql<number>`(select count(*)::int from ${priceListItems} where ${priceListItems.priceListId} = "price_lists"."id")`,
    accounts: sql<number>`(select count(*)::int from ${companies} where ${companies.priceListId} = "price_lists"."id")`,
  }).from(priceLists).orderBy(asc(priceLists.name)), s.actor.organisationId);

  return (
    <>
      <p><a href="/admin/accounts">← Accounts</a></p>
      <h1>Price lists</h1>
      <p className="adm-muted">Special prices for businesses, resellers and schools. An account on a list pays the list price for an item, with lower prices from a minimum quantity if you set them; items not on the list are at the normal price.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Name</th><th>For</th><th className="adm-num">Prices</th><th className="adm-num">Accounts</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map(({ p, items, accounts }) => (
              <tr key={p.id}>
                <td><a href={`/admin/accounts/price-lists/${p.id}`}>{p.name}</a></td>
                <td>{KIND_LABEL[p.kind] ?? p.kind}</td>
                <td className="adm-num">{items}</td>
                <td className="adm-num">{accounts}</td>
                <td><span className={`adm-pill ${p.active ? 'ok' : ''}`}>{p.active ? 'active' : 'off'}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">No price lists yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>Add a price list</h2>
        <form action={createPriceListAction} className="adm-filters" style={{ marginBottom: 0 }}>
          <label className="grow">Name <input name="name" required /></label>
          <label>For <select name="kind" defaultValue="company">{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button className="adm-btn">Add price list</button>
        </form>
      </section>
    </>
  );
}
