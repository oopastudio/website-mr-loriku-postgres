import type { Metadata } from 'next';
import { asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { customerAccounts, schoolItems } from '@/modules/portal/schema';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';

export const metadata: Metadata = { title: 'Schools' };

export default async function SchoolsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'school_storefront.manage')) return <NotAllowed />;
  const rows = await withOrg((tx) => tx.select({
    c: companies,
    items: sql<number>`(select count(*)::int from ${schoolItems} where ${schoolItems.companyId} = "companies"."id" and ${schoolItems.active})`,
    parents: sql<number>`(select count(*)::int from ${customerAccounts} where ${customerAccounts.schoolId} = "companies"."id" and ${customerAccounts.deletedAt} is null)`,
  }).from(companies).where(eq(companies.type, 'school')).orderBy(asc(companies.name)), s.actor.organisationId);

  return (
    <>
      <h1>Schools</h1>
      <p className="adm-muted">Each school has its own shop: parents join with the school’s code and see only its uniform, at its prices, with names added where allowed.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>School</th><th>Join code</th><th className="adm-num">Items on sale</th><th className="adm-num">Parents joined</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map(({ c, items, parents }) => (
              <tr key={c.id}>
                <td><a href={`/admin/schools/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code}</div></td>
                <td>{c.joinCode ? <code>{c.joinCode}</code> : <span className="adm-muted">No code yet</span>}</td>
                <td className="adm-num">{items}</td>
                <td className="adm-num">{parents}</td>
                <td><span className={`adm-pill ${c.status === 'approved' ? 'ok' : 'warn'}`}>{c.status}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="adm-muted">No schools yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
