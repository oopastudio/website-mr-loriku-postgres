import type { Metadata } from 'next';
import { asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { customerAccounts, schoolItems } from '@/modules/portal/schema';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Schools') }; }

export default async function SchoolsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'school_storefront.manage')) return <NotAllowed />;
  const tr = await staffTr();
  const rows = await withOrg((tx) => tx.select({
    c: companies,
    items: sql<number>`(select count(*)::int from ${schoolItems} where ${schoolItems.companyId} = "companies"."id" and ${schoolItems.active})`,
    parents: sql<number>`(select count(*)::int from ${customerAccounts} where ${customerAccounts.schoolId} = "companies"."id" and ${customerAccounts.deletedAt} is null)`,
  }).from(companies).where(eq(companies.type, 'school')).orderBy(asc(companies.name)), s.actor.organisationId);

  return (
    <>
      <h1>{tr('Schools')}</h1>
      <p className="adm-muted">{tr('Each school has its own shop: parents join with the school’s code and see only its uniform, at its prices, with names added where allowed.')}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('School')}</th><th>{tr('Join code')}</th><th className="adm-num">{tr('Items on sale')}</th><th className="adm-num">{tr('Parents joined')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ c, items, parents }) => (
              <tr key={c.id}>
                <td><a href={`/admin/schools/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code}</div></td>
                <td>{c.joinCode ? <code>{c.joinCode}</code> : <span className="adm-muted">{tr('No code yet')}</span>}</td>
                <td className="adm-num">{items}</td>
                <td className="adm-num">{parents}</td>
                <td><span className={`adm-pill ${c.status === 'approved' ? 'ok' : 'warn'}`}>{tr.msg(c.status)}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={5}>{tr('No schools yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
