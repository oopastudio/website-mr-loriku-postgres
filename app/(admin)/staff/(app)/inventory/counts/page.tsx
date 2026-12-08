import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { desc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { stockCounts } from '@/modules/inventory/schema';
import { createCountAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, listLocations } from '../../data';
import { canCounts } from '../../access';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Stock counts') };
}

const STATUS_PILL: Record<string, string> = { open: '', submitted: 'warn', approved: 'ok', rejected: 'bad', discarded: '' }; // discarded: QA loop 2026-12-03, L1 O-29

export default async function CountsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canCounts(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [locations, rows] = await Promise.all([
    listLocations(orgId),
    withOrg((tx) => tx.select({ c: stockCounts, by: staff.name, lines: sql<number>`(select count(*) from stock_count_lines l where l.count_id = stock_counts.id)`.mapWith(Number) })
      .from(stockCounts).leftJoin(staff, eq(staff.id, stockCounts.createdBy)).orderBy(desc(stockCounts.id)).limit(100), orgId),
  ]);
  const locCode = new Map(locations.map((l) => [l.id, l.code]));

  return (
    <>
      <h1>{tr('Stock counts')}</h1>
      <p className="adm-muted">{tr('Count what’s on the shelf, submit, and a Manager approves: then one set of history entries posts the differences. Opening stock goes in the same way.')}</p>
      <Flash {...await searchParams} />
      {can(s.actor, 'stock.count.submit') && (
        <form className="adm-filters adm-card" action={createCountAction} style={{ padding: 16 }}>
          <label>{tr('Location')}
            <select name="locationId">{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
          </label>
          <label className="grow">{tr('Note')} <input name="note" placeholder={tr('e.g. Opening stock, aisle 3, monthly count')} /></label>
          <button className="adm-btn">{tr('Start a count')}</button>
        </form>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Location')}</th><th>{tr('Note')}</th><th className="adm-num">{tr('Lines')}</th><th>{tr('Started')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ c, by, lines }) => (
              <tr key={c.id}>
                <td><a href={`/staff/inventory/counts/${c.id}`}>{c.number}</a></td>
                <td>{locCode.get(c.locationId)}</td>
                <td className="adm-wrap">{c.note}</td>
                <td className="adm-num">{lines}</td>
                <td>{fmtDate(c.createdAt, tr.lang)}<div className="adm-sub">{by}</div></td>
                <td><span className={`adm-pill ${STATUS_PILL[c.status]}`}>{tr.msg(c.status)}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={6}>{tr('No counts yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
