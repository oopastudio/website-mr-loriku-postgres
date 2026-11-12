import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { and, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { customerAccounts, schoolItems } from '@/modules/portal/schema';
import { money, plain } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { resetJoinCodeAction, setSchoolItemAction } from '../actions';
import { findVariants, shopPrice, variantNames } from '../data';
import { FIND_LIMIT } from '@/modules/catalogue/search';
import { FindMore } from '../../FindMore';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('School') }; }

async function ItemFields({ form, price, limit, service, active }: { form: string; price: string; limit: number | null; service: string | null; active: boolean }) {
  const tr = await staffTr();
  return (
    <>
      <td><input form={form} name="price" inputMode="decimal" required defaultValue={price} aria-label={tr('School price in dollars')} style={{ width: 96 }} /></td>
      <td><input form={form} name="nameMaxChars" type="number" min={1} max={40} defaultValue={limit ?? ''} placeholder={tr('No names')} aria-label={tr('Most characters in a name')} style={{ width: 110 }} /></td>
      <td>
        <select form={form} name="service" defaultValue={service ?? ''} aria-label={tr('How names are added')}>
          <option value="">{tr('No names')}</option><option value="embroidery">{tr('Embroidery')}</option><option value="printing">{tr('Printing')}</option>
        </select>
      </td>
      <td><label className="adm-check"><input form={form} type="checkbox" name="active" defaultChecked={active} /> {tr('On sale')}</label></td>
    </>
  );
}

export default async function SchoolPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'school_storefront.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [data, found] = await Promise.all([
    withOrg(async (tx) => {
      const [c] = await tx.select().from(companies).where(and(eq(companies.id, id), eq(companies.type, 'school')));
      if (!c) return null;
      const items = await tx.select().from(schoolItems).where(eq(schoolItems.companyId, id));
      const [{ parents }] = await tx.select({ parents: sql<number>`count(*)::int` }).from(customerAccounts).where(and(eq(customerAccounts.schoolId, id), sql`${customerAccounts.deletedAt} is null`));
      return { c, items, parents, names: await variantNames(tx, items.map((i) => i.variantId)) };
    }, orgId),
    findVariants(orgId, sp.find),
  ]);
  if (!data) notFound();
  const { c, items, parents, names } = data;
  const sorted = [...items].sort((a, b) => (names.get(a.variantId)?.product ?? '').localeCompare(names.get(b.variantId)?.product ?? '') || a.variantId - b.variantId);
  const have = new Set(items.map((i) => i.variantId));
  const h = await headers();
  const site = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('x-forwarded-host') ?? h.get('host') ?? ''}`;

  return (
    <>
      <p><a className="adm-back" href="/admin/schools">{tr('Back')}</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{c.name}</h1><div className="adm-sub">{c.code} · {parents === 1 ? tr('{n} parent joined', { n: parents }) : tr('{n} parents joined', { n: parents })}</div></div>
        <a className="adm-btn ghost" href={`/admin/accounts/${c.id}`}>{tr('Open account')}</a>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {c.status !== 'approved' && <p className="adm-msg info">{tr('This school’s account is {status}. Parents can join only once it’s approved.', { status: tr.msg(c.status) })}</p>}

      <section className="adm-card">
        <h2 style={{ marginTop: 0 }}>{tr('Join code')}</h2>
        {c.joinCode ? (
          <>
            <p style={{ margin: '0 0 12px' }}><code style={{ fontSize: 20, letterSpacing: 2 }}>{c.joinCode}</code></p>
            <p className="adm-sub" style={{ margin: '0 0 4px' }}>{tr('Text for the school to send parents:')}</p>
            <p className="adm-secret" style={{ textAlign: 'left', margin: '0 0 16px' }}>
              Order {c.name} uniforms from Mr. Loriku: sign in or create an account at {site}/account, then enter the school code {c.joinCode} under School uniforms.
            </p>
          </>
        ) : <p className="adm-muted">{tr('No code yet. Make one to let parents join.')}</p>}
        <form action={resetJoinCodeAction}>
          <input type="hidden" name="schoolId" value={c.id} />
          <button className="adm-btn ghost">{c.joinCode ? tr('Make a new code') : tr('Make a code')}</button>
          {c.joinCode && <span className="adm-sub" style={{ marginLeft: 12 }}>{tr('The current code stops working. Parents who already joined stay joined.')}</span>}
        </form>
      </section>

      <h2>{tr('Items')}</h2>
      <p className="adm-muted">{tr('Only these items show in the school’s shop. Set a name limit to let parents add a name, and how it’s added.')}</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Shop price')}</th><th>{tr('School price ($)')}</th><th>{tr('Name limit')}</th><th>{tr('Names by')}</th><th>{tr('Status')}</th><th /></tr></thead>
          <tbody>
            {sorted.map((i) => {
              const n = names.get(i.variantId);
              const form = `si-${i.id}`;
              return (
                <tr key={i.id}>
                  <td>{n?.product ?? tr('Variant {id}', { id: i.variantId })}<div className="adm-sub">{n?.variant}{n?.sku ? ` · ${n.sku}` : ''}</div></td>
                  <td className="adm-num">{n ? money(shopPrice(n)) : ''}</td>
                  <ItemFields form={form} price={plain(i.priceCents)} limit={i.nameMaxChars} service={i.service} active={i.active} />
                  <td>
                    <form id={form} action={setSchoolItemAction}>
                      <input type="hidden" name="schoolId" value={c.id} /><input type="hidden" name="variantId" value={i.variantId} />
                      <button className="adm-btn small">{tr('Save')}</button>
                    </form>
                  </td>
                </tr>
              );
            })}
            {!sorted.length && <EmptyRows cols={7}>{tr('No items yet. Find one below to add it.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <section className="adm-card" style={{ marginTop: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Add an item')}</h2>
        <form className="adm-filters">
          <input className="grow" name="find" defaultValue={sp.find} placeholder={tr('SKU, barcode or product name')} aria-label={tr('Find an item')} />
          <button className="adm-btn ghost">{tr('Find')}</button>
        </form>
        {sp.find && (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Shop price')}</th><th>{tr('School price ($)')}</th><th>{tr('Name limit')}</th><th>{tr('Names by')}</th><th>{tr('Status')}</th><th /></tr></thead>
              <tbody>
                {found.map((v) => {
                  const form = `nv-${v.id}`;
                  return (
                    <tr key={v.id}>
                      <td>{v.product}<div className="adm-sub">{v.variant}{v.sku ? ` · ${v.sku}` : ''}</div></td>
                      <td className="adm-num">{money(shopPrice(v))}</td>
                      {have.has(v.id) ? <td colSpan={5} className="adm-muted">{tr('Already on the list above.')}</td> : (
                        <>
                          <ItemFields form={form} price={plain(shopPrice(v))} limit={null} service={null} active />
                          <td>
                            <form id={form} action={setSchoolItemAction}>
                              <input type="hidden" name="schoolId" value={c.id} /><input type="hidden" name="variantId" value={v.id} />
                              <button className="adm-btn small">{tr('Add')}</button>
                            </form>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
                {!found.length && <EmptyRows cols={7}>{tr('Nothing matches “{find}”.', { find: sp.find })}</EmptyRows>}
{found.length >= FIND_LIMIT && <tr><td colSpan={7}><FindMore count={found.length} find={sp.find} /></td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
