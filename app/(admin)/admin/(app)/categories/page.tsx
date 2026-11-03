import type { Metadata } from 'next';
import { asc, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { attributeDefinitions, categoryAttributes, products } from '@/modules/catalogue/schema';
import { categoryIndex } from '../inventory/queries';
import { NotAllowed } from '../NotAllowed';

export const metadata: Metadata = { title: 'Categories' };

// Read-only for now: the tree comes from spec section 2 (seeded); codes are fixed once used.
export default async function CategoriesPage() {
  const s = await requireStaff();
  if (!can(s.actor, 'product.view')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [cats, counts, attrs, links] = await Promise.all([
    categoryIndex(orgId),
    withOrg((tx) => tx.select({ id: products.categoryId, n: sql<number>`count(*)::int` }).from(products).groupBy(products.categoryId), orgId),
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

  return (
    <>
      <h1>Categories</h1>
      <p className="adm-muted">Each product lives in one lowest-level category. Codes build the SKU and never change once used. {unplaced > 0 && <a href="/admin/products?category=none">{unplaced.toLocaleString()} products still need a category →</a>}</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Category</th><th>Code</th><th>Tetun</th><th>Attributes</th><th>Rules</th><th className="adm-num">Products</th></tr></thead>
          <tbody>
            {ordered.map((c) => (
              <tr key={c.id} className={c.active ? undefined : 'adm-muted'}>
                <td style={{ paddingLeft: 12 + (c.depth - 1) * 22, fontWeight: c.depth === 1 ? 700 : c.depth === 2 ? 600 : 400 }}>
                  <a href={`/admin/products?category=${c.id}`}>{c.nameEn}</a>
                </td>
                <td><code>{c.path}</code></td>
                <td>{c.nameTet === c.nameEn ? <span className="adm-sub">to translate</span> : c.nameTet}</td>
                <td className="adm-sub">{attrNames(c.id)}</td>
                <td>{!c.active && <span className="adm-pill bad">Closed</span>} {!c.stockTracked && <span className="adm-pill">Not stocked</span>} {c.expiryRequired && <span className="adm-pill warn">Expiry required</span>}</td>
                <td className="adm-num">{total(c.path).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Attributes</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Attribute</th><th>Tetun</th><th>Type</th><th>Variant axis</th><th>Values</th></tr></thead>
          <tbody>
            {attrs.map((a) => (
              <tr key={a.id}>
                <td>{a.nameEn}</td><td>{a.nameTet}</td><td>{a.type}</td><td>{a.variantAxis ? 'Yes' : 'No'}</td>
                <td className="adm-sub">{a.allowedValues?.map((v) => v.en).join(', ') ?? 'Free text'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
