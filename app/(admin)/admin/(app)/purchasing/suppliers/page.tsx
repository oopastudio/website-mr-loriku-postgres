import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import type { Tr } from '@/lib/i18n/tr-core';
import { createSupplierAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { canEditSuppliers, canPurchasing, listCurrencies, listSuppliers } from '../data';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Suppliers') };
}

export function SupplierFields({ s, currencies, tr }: { tr: Tr; s?: { name: string; country: string; phone: string | null; email: string | null; defaultCurrency: string; termsDays: number; leadTimeDays: number; note: string | null }; currencies: { code: string }[] }) {
  return (
    <>
      <label className="grow">{tr('Name')} <input name="name" required defaultValue={s?.name} /></label>
      <label>{tr('Country')} <input name="country" required maxLength={2} placeholder="AU" defaultValue={s?.country} style={{ width: 72 }} /></label>
      <label>{tr('Currency')}
        <select name="currency" defaultValue={s?.defaultCurrency ?? 'USD'}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
      </label>
      <label>{tr('Terms (days)')} <input name="termsDays" type="number" min={0} defaultValue={s?.termsDays ?? 30} style={{ width: 96 }} /></label>
      <label>{tr('Lead time (days)')} <input name="leadTimeDays" type="number" min={0} defaultValue={s?.leadTimeDays ?? 14} style={{ width: 96 }} /></label>
      <label>{tr('Phone')} <input name="phone" defaultValue={s?.phone ?? ''} /></label>
      <label>{tr('Email')} <input name="email" type="email" defaultValue={s?.email ?? ''} /></label>
      <label className="grow">{tr('Note')} <input name="note" defaultValue={s?.note ?? ''} /></label>
    </>
  );
}

export default async function SuppliersPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [rows, currencies] = await Promise.all([listSuppliers(orgId), listCurrencies(orgId)]);

  return (
    <>
      <h1>{tr('Suppliers')}</h1>
      <p className="adm-muted">{tr('Who we buy from, in which currency, and how long they take. Their codes start with the country.')}</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Currency')}</th><th className="adm-num">{tr('Terms')}</th><th className="adm-num">{tr('Lead time')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><a href={`/admin/purchasing/suppliers/${r.id}`}>{r.code}</a></td>
                <td>{r.name}<div className="adm-sub">{[fmtPhone(r.phone), r.email].filter(Boolean).join(' · ')}</div></td>
                <td>{r.defaultCurrency}</td>
                <td className="adm-num">{r.termsDays === 1 ? tr('{n} day', { n: 1 }) : tr('{n} days', { n: r.termsDays })}</td>
                <td className="adm-num">{r.leadTimeDays === 1 ? tr('{n} day', { n: 1 }) : tr('{n} days', { n: r.leadTimeDays })}</td>
                <td><span className={`adm-pill ${r.active ? 'ok' : ''}`}>{r.active ? tr('active') : tr('inactive')}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={6}>{tr('No suppliers yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {canEditSuppliers(s.actor) && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Add a supplier')}</h2>
          <form action={createSupplierAction} className="adm-filters">
            <SupplierFields currencies={currencies} tr={tr} />
            <button className="adm-btn">{tr('Add supplier')}</button>
          </form>
        </section>
      )}
    </>
  );
}
