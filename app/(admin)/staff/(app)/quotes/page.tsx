import type { Metadata } from 'next';
import { and, desc, eq, like as likeOp, or, sql, type SQL } from 'drizzle-orm';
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
import { money, QUOTE_PILL } from './data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Quotes') }; }
const PAGE = 50;
const STATUSES = ['draft', 'sent', 'accepted', 'converted', 'declined', 'expired'];

export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; page?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  // One row per quote number: its latest version
  const where: SQL[] = [sql`${quotes.version} = (select max(q2.version) from quotes q2 where q2.organisation_id = ${quotes.organisationId} and q2.number = ${quotes.number})`];
  if (sp.status && STATUSES.includes(sp.status)) where.push(eq(quotes.status, sp.status));
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(likeOp(quotes.number, like), likeOp(quotes.customerName, like), likeOp(quotes.customerPhone, like), likeOp(quotes.customerEmail, like), likeOp(companies.name, like))!);
  }
  const rows = await withOrg((tx) => tx.select({ q: quotes, company: companies.name }).from(quotes).leftJoin(companies, eq(companies.id, quotes.companyId))
    .where(and(...where)).orderBy(desc(quotes.createdAt)).limit(PAGE + 1).offset((page - 1) * PAGE), s.actor.organisationId);
  const list = rows.slice(0, PAGE);
  const today = diliDay();
  return (
    <>
      <div className="adm-between">
        <h1>{tr('Quotes')}</h1>
        <a className="adm-btn" href="/staff/quotes/new">{tr('New quote')}</a>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Quote number, customer or account')} defaultValue={sp.q} aria-label={tr('Search')} />
        <select name="status" defaultValue={sp.status ?? ''} aria-label={tr('Status')}>
          <option value="">{tr('Any status')}</option>
          {STATUSES.map((x) => <option key={x} value={x}>{statusLabel(tr, x)}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Customer')}</th><th>{tr('Created')}</th><th>{tr('Valid until')}</th><th className="adm-num">{tr('Total')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {list.map(({ q, company }) => (
              <tr key={q.id}>
                <td style={{ whiteSpace: 'nowrap' }}><a href={`/staff/quotes/${q.id}`}>{q.number}</a>{q.version > 1 && <span className="adm-sub"> · {tr('version {n}', { n: q.version })}</span>}</td>
                <td>{company ?? q.customerName}{company && q.customerName && <div className="adm-sub">{q.customerName}</div>}{q.customerPhone && <div className="adm-sub">{phone(q.customerPhone)}</div>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(q.createdAt, tr.lang)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(q.validUntil, tr.lang)}{q.status === 'sent' && q.validUntil < today && <div className="adm-sub">{tr('past its date')}</div>}</td>
                <td className="adm-num">{money(q.totalCents)}</td>
                <td><span className={`adm-pill ${QUOTE_PILL[q.status] ?? ''}`}>{statusLabel(tr, q.status)}</span></td>
              </tr>
            ))}
            {!list.length && <EmptyRows cols={6}>{sp.q || sp.status ? tr('No quotes match.') : tr('No quotes yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      <Pager page={page} hasMore={rows.length > PAGE} href={(p) => withParams('/staff/quotes', { q: sp.q, status: sp.status, page: p })} />
    </>
  );
}
