import type { Metadata } from 'next';
import { asc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, type Actor } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { agedReceivables, balanceOf } from '@/modules/customers/service';
import { BUCKETS } from '@/modules/purchasing/payables';
import { createCompanyAction } from '../purchasing/actions';
import { money } from '../purchasing/data';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';

export const metadata: Metadata = { title: 'Accounts' };
export const canAccounts = (a: Actor) => (['invoice.create', 'credit.manage', 'credit.release', 'report.view'] as const).some((p) => can(a, p));
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };

export function CompanyFields({ c }: { c?: { name: string; type: string; phone: string | null; email: string | null; address: string | null; taxNumber: string | null; paymentTermsDays: number; creditLimitCents: number } }) {
  return (
    <>
      <label className="grow">Name <input name="name" required defaultValue={c?.name} /></label>
      <label>Type <select name="type" defaultValue={c?.type ?? 'business'}><option value="business">Business</option><option value="reseller">Reseller</option></select></label>
      <label>Terms (days) <input name="termsDays" type="number" min={0} defaultValue={c?.paymentTermsDays ?? 30} style={{ width: 96 }} /></label>
      <label>Credit limit ($) <small>Blank for no limit</small><input name="creditLimit" inputMode="decimal" defaultValue={c?.creditLimitCents ? (c.creditLimitCents / 100).toFixed(2) : ''} style={{ width: 130 }} /></label>
      <label>Phone <input name="phone" defaultValue={c?.phone ?? ''} /></label>
      <label>Email <input name="email" type="email" defaultValue={c?.email ?? ''} /></label>
      <label>Tax number <input name="taxNumber" defaultValue={c?.taxNumber ?? ''} /></label>
      <label className="grow">Address <input name="address" defaultValue={c?.address ?? ''} /></label>
    </>
  );
}

export default async function AccountsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canAccounts(s.actor)) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const { rows, aged } = await withOrg(async (tx) => {
    const list = await tx.select().from(companies).orderBy(asc(companies.name));
    const rows = await Promise.all(list.map(async (c) => ({ c, balance: await balanceOf(tx, c.id) })));
    return { rows, aged: await agedReceivables(tx) };
  }, orgId);

  return (
    <>
      <h1>Accounts</h1>
      <p className="adm-muted">Businesses and resellers who buy on terms. An account goes on hold when an invoice is too far overdue or the balance passes its credit limit; new invoices are refused until it’s paid or the Owner or Accountant releases it.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th className="adm-num">Terms</th><th className="adm-num">Credit limit</th><th className="adm-num">Balance</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map(({ c, balance }) => (
              <tr key={c.id}>
                <td><a href={`/admin/accounts/${c.id}`}>{c.code}</a></td>
                <td>{c.name}<div className="adm-sub">{c.type}</div></td>
                <td className="adm-num">{c.paymentTermsDays} days</td>
                <td className="adm-num">{c.creditLimitCents ? money(c.creditLimitCents) : 'No limit'}</td>
                <td className={`adm-num ${balance < 0 ? 'adm-pos' : ''}`}>{money(balance)}</td>
                <td>{c.onHold ? <span className="adm-pill bad" title={c.holdReason ?? ''}>on hold</span> : <span className={`adm-pill ${c.status === 'approved' ? 'ok' : ''}`}>{c.status}</span>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="adm-muted">No accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>Owed to us</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Account</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{BUCKET_LABEL[b]}</th>)}<th className="adm-num">Unapplied credit</th><th className="adm-num">Total</th></tr></thead>
          <tbody>
            {aged.map((a) => (
              <tr key={a.companyId}>
                <td><a href={`/admin/accounts/${a.companyId}`}>{a.company}</a></td>
                {BUCKETS.map((b) => <td key={b} className={`adm-num ${b !== 'current' && a[b] > 0 ? 'adm-neg' : ''}`}>{a[b] ? money(a[b]) : ''}</td>)}
                <td className="adm-num">{a.unallocated ? money(-a.unallocated) : ''}</td>
                <td className="adm-num"><b>{money(a.total - a.unallocated)}</b></td>
              </tr>
            ))}
            {!aged.length && <tr><td colSpan={8} className="adm-muted">Nothing owed.</td></tr>}
          </tbody>
        </table>
      </div>

      {can(s.actor, 'invoice.create') && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Add an account</h2>
          <form action={createCompanyAction} className="adm-filters"><CompanyFields /><button className="adm-btn">Add account</button></form>
        </section>
      )}
    </>
  );
}
