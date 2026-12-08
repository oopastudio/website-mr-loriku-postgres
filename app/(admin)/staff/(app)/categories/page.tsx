import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { asc, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { attributeDefinitions, categoryAttributes, products } from '@/modules/catalogue/schema';
import { categoryIndex } from '../inventory/queries';
import { NotAllowed } from '../NotAllowed';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Categories') };
}

// Read-only for now: the tree comes from spec section 2 (seeded); codes are fixed once used.
export default async function CategoriesPage() {
  const s = await requireStaff();
  if (!can(s.actor, 'product.view')) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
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
  const untranslated = cats.rows.filter((c) => c.nameTet === c.nameEn).length;
  const rules = (c: (typeof cats.rows)[number]) => (
    <>
      {!c.active && <span className="adm-pill bad">{tr('Closed')}</span>}
      {!c.stockTracked && <span className="adm-pill">{tr('Not stocked')}</span>}
      {c.expiryRequired && <span className="adm-pill warn">{tr('Expiry required')}</span>}
    </>
  );
  // Only shown when it differs from the English name, so an untranslated tree isn't "to translate" on every line
  const tet = (c: (typeof cats.rows)[number]) => (c.nameTet !== c.nameEn ? <small lang="tet">{c.nameTet}</small> : null);

  return (
    <>
      <h1>{tr('Categories')}</h1>
      <p className="adm-muted">{tr('Each product lives in one lowest-level category. Codes build the SKU and never change once used.')}</p>
      <div className="adm-cat-facts">
        <span><b>{cats.rows.filter((c) => c.depth === 1).length}</b> {tr('top-level')}</span>
        <span><b>{cats.rows.length}</b> {tr('categories in all')}</span>
        {unplaced > 0 && <a href="/staff/products?category=none"><b>{unplaced.toLocaleString()}</b> {unplaced === 1 ? tr('product needs a category') : tr('products need a category')}</a>}
        {untranslated > 0 && <span className="warn"><b>{untranslated}</b> {tr('without a Tetun name')}</span>}
      </div>

      <div className="adm-cat-list">
        {ordered.filter((c) => c.depth === 1).map((top) => {
          const n = total(top.path);
          return (
            <details key={top.id} className={`adm-cat${top.active ? '' : ' is-closed'}`} open>
              <summary>
                <span className="adm-cat-name">
                  <a href={`/staff/products?category=${top.id}`}>{top.nameEn}</a>
                  {tet(top)}
                  <span className="adm-cat-rules">{rules(top)}</span>
                </span>
                <code>{top.path}</code>
                <span className="adm-cat-n">{tr('{n} products', { n: n.toLocaleString() })}</span>
              </summary>
              {attrNames(top.id) && <p className="adm-cat-attrs">{attrNames(top.id).split(', ').map((a) => <span key={a} className="adm-pill">{a}</span>)}</p>}
              <ul className="adm-cat-tree">
                {kids(top.id).map((mid) => (
                  <li key={mid.id}>
                    <Row c={mid} n={total(mid.path)} of={n} tet={tet(mid)} rules={rules(mid)} attrs={attrNames(mid.id)} level={2} />
                    {kids(mid.id).length > 0 && (
                      <ul>
                        {kids(mid.id).map((leaf) => (
                          <li key={leaf.id}><Row c={leaf} n={total(leaf.path)} of={n} tet={tet(leaf)} rules={rules(leaf)} attrs={attrNames(leaf.id)} level={3} /></li>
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
          <thead><tr><th>{tr('Attribute')}</th><th>{tr('Tetun')}</th><th>{tr('Type')}</th><th>{tr('Variant axis')}</th><th>{tr('Values')}</th></tr></thead>
          <tbody>
            {attrs.map((a) => (
              <tr key={a.id}>
                <td>{a.nameEn}</td><td>{a.nameTet}</td><td>{tr.msg(a.type)}</td><td>{a.variantAxis ? tr('Yes') : tr('No')}</td>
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
/** One line of the tree: name (and Tetun), code, rules, and the product count with its share of the top-level group. */
function Row({ c, n, of, tet, rules, attrs, level }: { c: Cat; n: number; of: number; tet: React.ReactNode; rules: React.ReactNode; attrs: string; level: 2 | 3 }) {
  return (
    <div className={`adm-cat-row l${level}${c.active ? '' : ' is-closed'}`}>
      <span className="adm-cat-name">
        <a href={`/staff/products?category=${c.id}`}>{c.nameEn}</a>
        {tet}
        {attrs && <small>{attrs}</small>}
        <span className="adm-cat-rules">{rules}</span>
      </span>
      <code>{c.path}</code>
      <span className="adm-cat-n">
        <span className="adm-cat-bar" aria-hidden><i style={{ width: `${of ? Math.max(n ? 2 : 0, Math.round((n / of) * 100)) : 0}%` }} /></span>
        <span className={n ? undefined : 'adm-muted'}>{n.toLocaleString()}</span>
      </span>
    </div>
  );
}
