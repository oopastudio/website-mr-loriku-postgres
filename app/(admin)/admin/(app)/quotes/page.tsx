import type { Metadata } from 'next';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { quotes } from '@/modules/orders/schema';
import { diliDay } from '@/modules/platform/fx';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { fmtDate, fmtDay } from '../data';
import { label, money, QUOTE_PILL } from './data';
import { phone } from '@/lib/format';

export const metadata: Metadata = { title: 'Quotes' };
const PAGE = 50;
const STATUSES = ['draft', 'sent', 'accepted', 'converted', 'declined', 'expired'];

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  // One row per quote number: its latest version
  const where: SQL[] = [sql`${quotes.version} = (select max(q2.version) from quotes q2 where q2.organisation_id = ${quotes.organisationId} and q2.number = ${quotes.number})`];
  if (sp.status && STATUSES.includes(sp.status)) where.push(eq(quotes.status, sp.status));
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(ilike(quotes.number, like), ilike(quotes.customerName, like), ilike(quotes.customerPhone, like), ilike(quotes.customerEmail, like), ilike(companies.name, like))!);
  }
  const rows = await withOrg((tx) => tx.select({ q: quotes, company: companies.name }).from(quotes).leftJoin(companies, eq(companies.id, quotes.companyId))
    .where(and(...where)).orderBy(desc(quotes.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  const today = diliDay();
  return (
    <>
      <div className="adm-between">
        <h1>Quotes</h1>
        <a className="adm-btn" href="/admin/quotes/new">New quote</a>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder="Quote number, customer or account" defaultValue={sp.q} aria-label="Search" />
        <select name="status" defaultValue={sp.status ?? ''} aria-label="Status">
          <option value="">Any status</option>
          {STATUSES.map((x) => <option key={x} value={x}>{label(x)}</option>)}
        </select>
        <button className="adm-btn ghost">Search</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Customer</th><th>Created</th><th>Valid until</th><th className="adm-num">Total</th><th>Status</th></tr></thead>
          <tbody>
            {list.map(({ q, company }) => (
              <tr key={q.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/admin/quotes/${q.id}`}>{q.number}</a>{q.version > 1 && <span className="adm-sub"> · version {q.version}</span>}</td>
                <td>{company ?? q.customerName}{company && q.customerName && <div className="adm-sub">{q.customerName}</div>}{q.customerPhone && <div className="adm-sub">{phone(q.customerPhone)}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(q.createdAt)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(q.validUntil)}{q.status === 'sent' && q.validUntil < today && <div className="adm-sub">past its date</div>}</td>
                <td className="adm-num">{money(q.totalCents)}</td>
                <td><span className={`adm-pill ${QUOTE_PILL[q.status] ?? ''}`}>{label(q.status)}</span></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={6} className="adm-muted">{sp.q || sp.status ? 'No quotes match.' : 'No quotes yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/admin/quotes', { q: sp.q, status: sp.status, page: p })} />
    </>
  );
}
