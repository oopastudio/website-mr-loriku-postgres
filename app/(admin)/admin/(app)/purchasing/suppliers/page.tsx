import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { requireStaff } from '@/lib/auth/staff';
import { createSupplierAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { canEditSuppliers, canPurchasing, listCurrencies, listSuppliers } from '../data';

export const metadata: Metadata = { title: 'Suppliers' };

export function SupplierFields({ s, currencies }: { s?: { name: string; country: string; phone: string | null; email: string | null; defaultCurrency: string; termsDays: number; leadTimeDays: number; note: string | null }; currencies: { code: string }[] }) {
  return (
    <>
      <label className="grow">Name <input name="name" required defaultValue={s?.name} /></label>
      <label>Country <input name="country" required maxLength={2} placeholder="AU" defaultValue={s?.country} style={{ width: 72 }} /></label>
      <label>Currency
        <select name="currency" defaultValue={s?.defaultCurrency ?? 'USD'}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
      </label>
      <label>Terms (days) <input name="termsDays" type="number" min={0} defaultValue={s?.termsDays ?? 30} style={{ width: 96 }} /></label>
      <label>Lead time (days) <input name="leadTimeDays" type="number" min={0} defaultValue={s?.leadTimeDays ?? 14} style={{ width: 96 }} /></label>
      <label>Phone <input name="phone" defaultValue={s?.phone ?? ''} /></label>
      <label>Email <input name="email" type="email" defaultValue={s?.email ?? ''} /></label>
      <label className="grow">Note <input name="note" defaultValue={s?.note ?? ''} /></label>
    </>
  );
}

export default async function SuppliersPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [rows, currencies] = await Promise.all([listSuppliers(orgId), listCurrencies(orgId)]);

  return (
    <>
      <h1>Suppliers</h1>
      <p className="adm-muted">Who we buy from, in which currency, and how long they take. Their codes start with the country.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Code</th><th>Name</th><th>Currency</th><th className="adm-num">Terms</th><th className="adm-num">Lead time</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><a href={`/admin/purchasing/suppliers/${r.id}`}>{r.code}</a></td>
                <td>{r.name}<div className="adm-sub">{[fmtPhone(r.phone), r.email].filter(Boolean).join(' · ')}</div></td>
                <td>{r.defaultCurrency}</td>
                <td className="adm-num">{r.termsDays} days</td>
                <td className="adm-num">{r.leadTimeDays} days</td>
                <td><span className={`adm-pill ${r.active ? 'ok' : ''}`}>{r.active ? 'active' : 'inactive'}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="adm-muted">No suppliers yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {canEditSuppliers(s.actor) && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Add a supplier</h2>
          <form action={createSupplierAction} className="adm-filters">
            <SupplierFields currencies={currencies} />
            <button className="adm-btn">Add supplier</button>
          </form>
        </section>
      )}
    </>
  );
}
