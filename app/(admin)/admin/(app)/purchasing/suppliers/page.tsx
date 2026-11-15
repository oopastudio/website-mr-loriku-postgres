import type { Metadata } from 'next';
import { phone as fmtPhone } from '@/lib/format';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { createSupplierAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { canEditSuppliers, canPurchasing, listCurrencies, listSuppliers } from '../data';
import { EmptyRows } from '../../EmptyRows';
import { SupplierFields } from './SupplierFields';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Suppliers') };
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
