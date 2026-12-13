import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, asc, eq, gt, ne, or } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { agedReceivables, balancesOf } from '@/modules/customers/service';
import { companyUsers, customerAccounts } from '@/modules/portal/schema';
import { BUCKETS } from '@/modules/purchasing/payables';
import { createCompanyAction } from '../purchasing/actions';
import { label, money } from '../purchasing/data';
import { fmtDate } from '../data';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { decideApplicationAction } from './portal-actions';
import { canAccounts } from '../access';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';
import { withParams } from '../Pager';
import { CompanyFields } from './CompanyFields';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Customers') };
}
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };
// Accounts a page, by name; ?after=<id of the last one shown> is the next page (as the audit log pages)
const PAGE = 100;


export default async function AccountsPage({ searchParams }: { searchParams: Promise<Awaited<FlashParams> & { after?: string }> }) {
  const s = await requireStaff();
  if (!canAccounts(s.actor)) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const { after: afterParam, ...flash } = await searchParams;
  const after = afterParam && /^\d+$/.test(afterParam) ? Number(afterParam) : null;
  const { rows, more, aged, applications } = await withOrg(async (tx) => {
    // One page of accounts and their balances in one grouped query, not a query per account (pre-production test
    // 13 Dec 2026, finding 9: 1,652 balance queries took the page to 11–13 s)
    const [from] = after ? await tx.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, after)) : [];
    const list = await tx.select().from(companies)
      .where(and(ne(companies.status, 'applied'), from ? or(gt(companies.name, from.name), and(eq(companies.name, from.name), gt(companies.id, from.id))) : undefined))
      .orderBy(asc(companies.name), asc(companies.id)).limit(PAGE + 1);
    const page = list.slice(0, PAGE);
    const balances = await balancesOf(tx, page.map((c) => c.id));
    const rows = page.map((c) => ({ c, balance: balances.get(c.id) ?? 0 }));
    const applications = await tx.select({ c: companies, contact: customerAccounts.name, contactEmail: customerAccounts.email }).from(companies)
      .leftJoin(companyUsers, and(eq(companyUsers.companyId, companies.id), eq(companyUsers.role, 'buyer_admin')))
      .leftJoin(customerAccounts, eq(customerAccounts.id, companyUsers.accountId))
      .where(eq(companies.status, 'applied')).orderBy(asc(companies.createdAt));
    return { rows, more: list.length > PAGE, aged: await agedReceivables(tx), applications };
  }, orgId);
  const canApprove = can(s.actor, 'account.approve');
  const tr = await staffTr();

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Customers')}</h1>
        {can(s.actor, 'pricelist.manage') && <a className="adm-btn ghost" href="/staff/accounts/price-lists">{tr('Price lists')}</a>}
      </div>
      <p className="adm-muted">{tr('Businesses and resellers who buy on terms. An account goes on hold when an invoice is too far overdue or the balance passes its credit limit; new invoices are refused until it’s paid or the Owner or Accountant releases it.')}</p>
      <Flash {...flash} />

      {applications.length > 0 && (
        <>
          <h2>{tr('Applications')}</h2>
          <p className="adm-muted">{tr('Businesses and resellers who applied on the website. Approving lets their users sign in; either way they get an email.')}</p>
          <div className="adm-table-wrap" style={{ marginBottom: 24 }}>
            <table className="adm-table">
              <thead><tr><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Contact')}</th><th>{tr('Tax number')}</th><th>{tr('Expected volume')}</th><th>{tr('Applied')}</th>{canApprove && <th />}</tr></thead>
              <tbody>
                {applications.map(({ c, contact, contactEmail }) => (
                  <tr key={c.id}>
                    <td><a href={`/staff/accounts/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code}</div></td>
                    <td>{tr.msg(label(c.type))}</td>
                    {/* Long emails and notes wrap, so Approve and Decline stay on screen at 1280 (QA loop 2026-12-03, SO3-24) */}
                    <td style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{contact ?? '—'}<div className="adm-sub">{[contactEmail ?? c.email, fmtPhone(c.phone)].filter(Boolean).join(' · ')}</div></td>
                    <td>{c.taxNumber ?? '—'}</td>
                    <td style={{ maxWidth: 200, overflowWrap: 'anywhere' }}>{c.expectedVolume ?? '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.createdAt)}</td>
                    {canApprove && (
                      <td>
                        <div className="adm-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                          <form action={decideApplicationAction}><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="decision" value="approve" /><button className="adm-btn small">{tr('Approve')}</button></form>
                          <form action={decideApplicationAction}><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="decision" value="decline" /><button className="adm-btn ghost small">{tr('Decline')}</button></form>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2>{tr('Accounts')}</h2>
        </>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th className="adm-num">{tr('Terms')}</th><th className="adm-num">{tr('Credit limit')}</th><th className="adm-num">{tr('Balance')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ c, balance }) => (
              <tr key={c.id}>
                <td><a href={`/staff/accounts/${c.id}`}>{c.code}</a></td>
                <td>{c.name}<div className="adm-sub">{tr.msg(c.type)}</div></td>
                {/* Without a credit limit there are no terms to show: say so, not "30 days" (QA loop 2026-12-03, SO3-5) */}
                <td className="adm-num">{c.creditLimitCents ? tr('{n} days', { n: c.paymentTermsDays }) : tr('Pays on order')}</td>
                <td className="adm-num">{c.creditLimitCents ? money(c.creditLimitCents) : tr('No account buying')}</td>
                <td className={`adm-num ${balance < 0 ? 'adm-pos' : ''}`}>{money(balance)}</td>
                <td>{c.onHold ? <span className="adm-pill bad" title={tr.msg(c.holdReason ?? '')}>{tr('on hold')}</span> : <span className={`adm-pill ${c.status === 'approved' ? 'ok' : ''}`}>{tr.msg(c.status)}</span>}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={6}>{tr('No accounts yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {(more || after) && (
        <nav className="adm-pager" aria-label={tr('Pages')}>
          {after ? <a className="adm-btn ghost" href="/staff/accounts">{tr('First page')}</a> : <span />}
          <span />
          {more && rows.length > 0 ? <a className="adm-btn ghost" href={withParams('/staff/accounts', { after: rows[rows.length - 1].c.id })}>{tr('Next')}</a> : <span />}
        </nav>
      )}

      <h2>{tr('Owed to us')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Account')}</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{tr.msg(BUCKET_LABEL[b])}</th>)}<th className="adm-num">{tr('Unapplied credit')}</th><th className="adm-num">{tr('Total')}</th></tr></thead>
          <tbody>
            {aged.map((a) => (
              <tr key={a.companyId}>
                <td><a href={`/staff/accounts/${a.companyId}`}>{a.company}</a></td>
                {BUCKETS.map((b) => <td key={b} className={`adm-num ${b !== 'current' && a[b] > 0 ? 'adm-neg' : ''}`}>{a[b] ? money(a[b]) : ''}</td>)}
                <td className="adm-num">{a.unallocated ? money(-a.unallocated) : ''}</td>
                <td className="adm-num"><b>{money(a.total - a.unallocated)}</b></td>
              </tr>
            ))}
            {!aged.length && <EmptyRows cols={8}>{tr('Nothing owed.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {/* Adding an account is account.approve; terms and limit are credit.manage (29 Nov test, Low) */}
      {canApprove && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Add an account')}</h2>
          <form action={createCompanyAction} className="adm-filters"><CompanyFields credit={can(s.actor, 'credit.manage')} /><button className="adm-btn">{tr('Add account')}</button></form>
        </section>
      )}
    </>
  );
}
