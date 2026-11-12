import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { and, asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { agedReceivables, balanceOf } from '@/modules/customers/service';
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

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Accounts') };
}
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };

export async function CompanyFields({ c }: { c?: { name: string; type: string; phone: string | null; email: string | null; address: string | null; taxNumber: string | null; paymentTermsDays: number; creditLimitCents: number } }) {
  const tr = await staffTr();
  return (
    <>
      <label className="grow">{tr('Name')} <input name="name" required defaultValue={c?.name} /></label>
      <label>{tr('Type')} <select name="type" defaultValue={c?.type ?? 'business'}><option value="business">{tr('Business')}</option><option value="reseller">{tr('Reseller')}</option><option value="school">{tr('School')}</option></select></label>
      <label>{tr('Terms (days)')} <input name="termsDays" type="number" min={0} defaultValue={c?.paymentTermsDays ?? 30} style={{ width: 96 }} /></label>
      <label>{tr('Credit limit ($)')} <small>{tr('Blank for no limit')}</small><input name="creditLimit" inputMode="decimal" defaultValue={c?.creditLimitCents ? (c.creditLimitCents / 100).toFixed(2) : ''} style={{ width: 130 }} /></label>
      <label>{tr('Phone')} <input name="phone" defaultValue={c?.phone ?? ''} /></label>
      <label>{tr('Email')} <input name="email" type="email" defaultValue={c?.email ?? ''} /></label>
      <label>{tr('Tax number')} <input name="taxNumber" defaultValue={c?.taxNumber ?? ''} /></label>
      <label className="grow">{tr('Address')} <input name="address" defaultValue={c?.address ?? ''} /></label>
    </>
  );
}

export default async function AccountsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canAccounts(s.actor)) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const { rows, aged, applications } = await withOrg(async (tx) => {
    const list = await tx.select().from(companies).orderBy(asc(companies.name));
    const rows = await Promise.all(list.filter((c) => c.status !== 'applied').map(async (c) => ({ c, balance: await balanceOf(tx, c.id) })));
    const applications = await tx.select({ c: companies, contact: customerAccounts.name, contactEmail: customerAccounts.email }).from(companies)
      .leftJoin(companyUsers, and(eq(companyUsers.companyId, companies.id), eq(companyUsers.role, 'buyer_admin')))
      .leftJoin(customerAccounts, eq(customerAccounts.id, companyUsers.accountId))
      .where(eq(companies.status, 'applied')).orderBy(asc(companies.createdAt));
    return { rows, aged: await agedReceivables(tx), applications };
  }, orgId);
  const canApprove = can(s.actor, 'account.approve');
  const tr = await staffTr();

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Accounts')}</h1>
        {can(s.actor, 'pricelist.manage') && <a className="adm-btn ghost" href="/admin/accounts/price-lists">{tr('Price lists')}</a>}
      </div>
      <p className="adm-muted">{tr('Businesses and resellers who buy on terms. An account goes on hold when an invoice is too far overdue or the balance passes its credit limit; new invoices are refused until it’s paid or the Owner or Accountant releases it.')}</p>
      <Flash {...await searchParams} />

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
                    <td><a href={`/admin/accounts/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code}</div></td>
                    <td>{tr.msg(label(c.type))}</td>
                    <td>{contact ?? '—'}<div className="adm-sub">{[contactEmail ?? c.email, fmtPhone(c.phone)].filter(Boolean).join(' · ')}</div></td>
                    <td>{c.taxNumber ?? '—'}</td>
                    <td>{c.expectedVolume ?? '—'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.createdAt, tr.lang)}</td>
                    {canApprove && (
                      <td>
                        <div className="adm-row" style={{ flexWrap: 'nowrap' }}>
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
                <td><a href={`/admin/accounts/${c.id}`}>{c.code}</a></td>
                <td>{c.name}<div className="adm-sub">{tr.msg(c.type)}</div></td>
                <td className="adm-num">{tr('{n} days', { n: c.paymentTermsDays })}</td>
                <td className="adm-num">{c.creditLimitCents ? money(c.creditLimitCents) : tr('No limit')}</td>
                <td className={`adm-num ${balance < 0 ? 'adm-pos' : ''}`}>{money(balance)}</td>
                <td>{c.onHold ? <span className="adm-pill bad" title={tr.msg(c.holdReason ?? '')}>{tr('on hold')}</span> : <span className={`adm-pill ${c.status === 'approved' ? 'ok' : ''}`}>{tr.msg(c.status)}</span>}</td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={6}>{tr('No accounts yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <h2>{tr('Owed to us')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Account')}</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{tr.msg(BUCKET_LABEL[b])}</th>)}<th className="adm-num">{tr('Unapplied credit')}</th><th className="adm-num">{tr('Total')}</th></tr></thead>
          <tbody>
            {aged.map((a) => (
              <tr key={a.companyId}>
                <td><a href={`/admin/accounts/${a.companyId}`}>{a.company}</a></td>
                {BUCKETS.map((b) => <td key={b} className={`adm-num ${b !== 'current' && a[b] > 0 ? 'adm-neg' : ''}`}>{a[b] ? money(a[b]) : ''}</td>)}
                <td className="adm-num">{a.unallocated ? money(-a.unallocated) : ''}</td>
                <td className="adm-num"><b>{money(a.total - a.unallocated)}</b></td>
              </tr>
            ))}
            {!aged.length && <EmptyRows cols={8}>{tr('Nothing owed.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {can(s.actor, 'invoice.create') && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Add an account')}</h2>
          <form action={createCompanyAction} className="adm-filters"><CompanyFields /><button className="adm-btn">{tr('Add account')}</button></form>
        </section>
      )}
    </>
  );
}
