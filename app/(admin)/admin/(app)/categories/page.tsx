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
      <h1>{tr('Categories')}</h1>
      <p className="adm-muted">{tr('Each product lives in one lowest-level category. Codes build the SKU and never change once used.')} {unplaced > 0 && <a href="/admin/products?category=none">{unplaced === 1 ? tr('{n} product still needs a category →', { n: unplaced.toLocaleString() }) : tr('{n} products still need a category →', { n: unplaced.toLocaleString() })}</a>}</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Category')}</th><th>{tr('Code')}</th><th>{tr('Tetun')}</th><th>{tr('Attributes')}</th><th>{tr('Rules')}</th><th className="adm-num">{tr('Products')}</th></tr></thead>
          <tbody>
            {ordered.map((c) => (
              <tr key={c.id} className={c.active ? undefined : 'adm-muted'}>
                <td style={{ paddingLeft: 12 + (c.depth - 1) * 22, fontWeight: c.depth === 1 ? 700 : c.depth === 2 ? 600 : 400 }}>
                  <a href={`/admin/products?category=${c.id}`}>{c.nameEn}</a>
                </td>
                <td><code>{c.path}</code></td>
                <td>{c.nameTet === c.nameEn ? <span className="adm-sub">{tr('to translate')}</span> : c.nameTet}</td>
                <td className="adm-sub">{attrNames(c.id)}</td>
                <td>{!c.active && <span className="adm-pill bad">{tr('Closed')}</span>} {!c.stockTracked && <span className="adm-pill">{tr('Not stocked')}</span>} {c.expiryRequired && <span className="adm-pill warn">{tr('Expiry required')}</span>}</td>
                <td className="adm-num">{total(c.path).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
