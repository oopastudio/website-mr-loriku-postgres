import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { asc, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { attributeDefinitions, categoryAttributes, products } from '@/modules/catalogue/schema';
import { categoryIndex } from '../inventory/queries';
import { NotAllowed } from '../NotAllowed';
import { ConfirmButton } from '../special-prices/ConfirmButton.client';
import { Flash } from '../Flash';
import { categoryInUse } from '@/modules/catalogue/categories';
import { createCategoryAction, deleteCategoryAction, updateCategoryAction } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Categories') };
}

// The tree from spec section 2, now editable (Han, 10 Dec 2026): add, rename, close or remove categories. Codes are
// fixed once made. ?add=top|<parent id> and ?edit=<id> open the form above the tree.
type Search = Promise<{ ok?: string; error?: string; add?: string; edit?: string }>;
export default async function CategoriesPage({ searchParams }: { searchParams: Search }) {
  const s = await requireStaff();
  if (!can(s.actor, 'product.view')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const sp = await searchParams;
  const canEdit = can(s.actor, 'category.manage');
  const [cats, counts, attrs, links] = await Promise.all([
    categoryIndex(orgId),
    withOrg((tx) => tx.select({ id: products.categoryId, n: sql<number>`count(*)`.mapWith(Number) }).from(products).groupBy(products.categoryId), orgId),
    withOrg((tx) => tx.select().from(attributeDefinitions).orderBy(asc(attributeDefinitions.id)), orgId),
    withOrg((tx) => tx.select().from(categoryAttributes), orgId),
  ]);
  const direct = new Map(counts.map((c) => [c.id, c.n]));
  const unplaced = counts.find((c) => c.id === null)?.n ?? 0;
  // Counts roll up the tree (spec section 2, rule 3)
  const total = (path: string) => cats.rows.filter((r) => r.path === path || r.path.startsWith(`${path}-`)).reduce((n, r) => n + (direct.get(r.id) ?? 0), 0);
  const ordered: typeof cats.rows = [];
  const walk = (parentId: number | null) => cats.rows.filter((r) => r.parentId === parentId).sort((a, b) => a.position - b.position).forEach((r) => { ordered.push(r); walk(r.id); });
  walk(null);
  const attrNames = (catId: number) => links.filter((l) => l.categoryId === catId).map((l) => attrs.find((a) => a.id === l.attributeId)?.nameEn).filter(Boolean).join(', ');

  const kids = (id: number) => ordered.filter((r) => r.parentId === id);
  const empty = cats.rows.filter((r) => !cats.rows.some((k) => k.parentId === r.id) && !direct.get(r.id)).length;
  const editing = canEdit && sp.edit ? cats.byId.get(Number(sp.edit)) : undefined;
  const addTo = canEdit && sp.add ? (sp.add === 'top' ? 'top' : cats.byId.get(Number(sp.add))) : undefined;
  const blocked = editing ? await categoryInUse(orgId, editing.id) : null;
  const edit = (id: number) => (canEdit ? <a className="adm-cat-edit" href={`/staff/categories?edit=${id}#form`}>{tr('Edit')}</a> : null);
  const rules = (c: (typeof cats.rows)[number]) => (
    <>
      {!c.active && <span className="adm-pill bad">{tr('Closed')}</span>}
      {!c.stockTracked && <span className="adm-pill">{tr('Not stocked')}</span>}
      {c.expiryRequired && <span className="adm-pill warn">{tr('Expiry required')}</span>}
    </>
  );

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Categories')}</h1>
        {canEdit && <a className="adm-btn" href="/staff/categories?add=top#form">{tr('Add category')}</a>}
      </div>
      <p className="adm-muted">{tr('Each product lives in one lowest-level category. Codes build the SKU and never change once used.')}</p>
      <Flash ok={sp.ok} error={sp.error} />

      {addTo && (
        <form id="form" action={createCategoryAction} className="adm-card adm-cat-form">
          <h2>{addTo === 'top' ? tr('Add a top-level category') : tr('Add a sub-category to {name}', { name: cats.label(addTo.id) })}</h2>
          {addTo !== 'top' && <input type="hidden" name="parentId" value={addTo.id} />}
          <div className="adm-cat-form-fields">
            <label>{tr('Name')}<input name="name" required maxLength={120} autoFocus /></label>
            <label>{tr('Code')}<input name="code" maxLength={3} pattern="[A-Za-z]{3}" placeholder={tr('Auto')} style={{ textTransform: 'uppercase' }} /></label>
          </div>
          <p className="adm-sub">{addTo === 'top' ? tr('3 letters, used at the start of SKUs. Leave blank to make one from the name. It can’t be changed later.') : tr('3 letters, added after {path} in SKUs. Leave blank to make one from the name. It can’t be changed later.', { path: addTo.path })}</p>
          <div className="adm-row">
            <ConfirmButton id="cat-add-title" label={tr('Add category')} title={tr('Add this category?')} confirm={tr('Add category')} cancel={tr('Cancel')} close={tr('Close')}
              summary={[`${tr('Name')}: {name}`, `${tr('Code')}: {code}`, addTo === 'top' ? tr('It will be a top-level category.') : tr('It will go under {name}.', { name: cats.label(addTo.id) }), tr('The code can’t be changed later.')]} />
            <a className="adm-btn ghost" href="/staff/categories">{tr('Cancel')}</a>
          </div>
        </form>
      )}

      {editing && (
        <div id="form" className="adm-card adm-cat-form">
          <h2>{tr('Edit {name}', { name: cats.label(editing.id) })} <code>{editing.path}</code></h2>
          <form action={updateCategoryAction}>
            <input type="hidden" name="id" value={editing.id} />
            <div className="adm-cat-form-fields">
              <label>{tr('Name')}<input name="name" required maxLength={120} defaultValue={editing.nameEn} autoFocus /></label>
            </div>
            <div className="adm-cat-form-checks">
              <label><input type="checkbox" name="active" defaultChecked={editing.active} /> {tr('Open: shown in the product and till pickers')}</label>
              <label><input type="checkbox" name="stockTracked" defaultChecked={editing.stockTracked} /> {tr('Stock counted (untick for services)')}</label>
              <label><input type="checkbox" name="expiryRequired" defaultChecked={editing.expiryRequired} /> {tr('Expiry date required when receiving stock')}</label>
            </div>
            <div className="adm-row">
              <ConfirmButton id="cat-save-title" label={tr('Save')} title={tr('Save changes to {name}?', { name: editing.nameEn })} confirm={tr('Save')} cancel={tr('Cancel')} close={tr('Close')}
                summary={[`${tr('Name')}: {name}`, tr('Products in this category keep their SKUs.')]} />
              {editing.depth < 3 && !direct.get(editing.id) && <a className="adm-btn ghost" href={`/staff/categories?add=${editing.id}#form`}>{tr('Add a sub-category')}</a>}
              <a className="adm-btn ghost" href="/staff/categories">{tr('Cancel')}</a>
            </div>
          </form>
          <form action={deleteCategoryAction} className="adm-cat-form-delete">
            <input type="hidden" name="id" value={editing.id} />
            {blocked ? <p className="adm-sub">{tr('Can’t be removed:')} {tr.msg(blocked)}</p> : <ConfirmButton id="cat-remove-title" tone="danger" label={tr('Remove category')} title={tr('Remove {name}?', { name: cats.label(editing.id) })} confirm={tr('Remove')} cancel={tr('Cancel')} close={tr('Close')}
              summary={[tr('{path} will be deleted. This can’t be undone.', { path: editing.path })]} />}
          </form>
        </div>
      )}

      <div className="adm-cat-facts">
        <span><b>{cats.rows.filter((c) => c.depth === 1).length}</b> {tr('top-level')}</span>
        <span><b>{cats.rows.length}</b> {tr('categories in all')}</span>
        {empty > 0 && <span><b>{empty}</b> {empty === 1 ? tr('empty category') : tr('empty categories')}</span>}
        {unplaced > 0 && <a href="/staff/products?category=none"><b>{unplaced.toLocaleString()}</b> {unplaced === 1 ? tr('product needs a category') : tr('products need a category')}</a>}
      </div>

      <div className="adm-cat-list">
        {ordered.filter((c) => c.depth === 1).map((top) => {
          const n = total(top.path);
          return (
            <details key={top.id} className={`adm-cat${top.active ? '' : ' is-closed'}`} open>
              <summary>
                <span className="adm-cat-name">
                  <a href={`/staff/products?category=${top.id}`}>{top.nameEn}</a>
                  <span className="adm-cat-rules">{rules(top)}</span>
                </span>
                <code>{top.path}</code>
                <span className="adm-cat-n">{tr('{n} products', { n: n.toLocaleString() })}</span>
                {edit(top.id)}
              </summary>
              {attrNames(top.id) && <p className="adm-cat-attrs">{attrNames(top.id).split(', ').map((a) => <span key={a} className="adm-pill">{a}</span>)}</p>}
              <ul className="adm-cat-tree">
                {kids(top.id).map((mid) => (
                  <li key={mid.id}>
                    <Row c={mid} n={total(mid.path)} of={n} rules={rules(mid)} attrs={attrNames(mid.id)} level={2} edit={edit(mid.id)} />
                    {kids(mid.id).length > 0 && (
                      <ul>
                        {kids(mid.id).map((leaf) => (
                          <li key={leaf.id}><Row c={leaf} n={total(leaf.path)} of={n} rules={rules(leaf)} attrs={attrNames(leaf.id)} level={3} edit={edit(leaf.id)} /></li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </div>

      <h2>{tr('Attributes')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Attribute')}</th><th>{tr('Type')}</th><th>{tr('Variant axis')}</th><th>{tr('Values')}</th></tr></thead>
          <tbody>
            {attrs.map((a) => (
              <tr key={a.id}>
                <td>{a.nameEn}</td><td>{tr.msg(a.type)}</td><td>{a.variantAxis ? tr('Yes') : tr('No')}</td>
                <td className="adm-sub">{a.allowedValues?.map((v) => v.en).join(', ') ?? tr('Free text')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Cat = { id: number; path: string; nameEn: string; active: boolean };
/** One line of the tree: name, code, rules, and the product count with its share of the top-level group. */
function Row({ c, n, of, rules, attrs, level, edit }: { c: Cat; n: number; of: number; rules: React.ReactNode; attrs: string; level: 2 | 3; edit: React.ReactNode }) {
  return (
    <div className={`adm-cat-row l${level}${c.active ? '' : ' is-closed'}`}>
      <span className="adm-cat-name">
        <a href={`/staff/products?category=${c.id}`}>{c.nameEn}</a>
        {attrs && <small>{attrs}</small>}
        <span className="adm-cat-rules">{rules}</span>
      </span>
      <code>{c.path}</code>
      <span className="adm-cat-n">
        <span className="adm-cat-bar" aria-hidden><i style={{ width: `${of ? Math.max(n ? 2 : 0, Math.round((n / of) * 100)) : 0}%` }} /></span>
        <span className={n ? undefined : 'adm-muted'}>{n.toLocaleString()}</span>
      </span>
      {edit}
    </div>
  );
}
