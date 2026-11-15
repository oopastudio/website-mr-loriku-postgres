import type { Metadata } from 'next';
import { desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { agedPayables, BUCKETS } from '@/modules/purchasing/payables';
import { supplierBills, suppliers } from '@/modules/purchasing/schema';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { label, listSuppliers, money } from '../data';
import { canBills } from '../../access';
import { fmtDay } from '../../data';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Supplier bills') };
}
export const BILL_PILL: Record<string, string> = { open: 'warn', part_paid: 'warn', paid: 'ok', void: '' };
export const MATCH_PILL: Record<string, string> = { matched: 'ok', variance: 'bad', accepted: 'lim' };
const BUCKET_LABEL = { current: 'Not due', d1_30: '1–30 days', d31_60: '31–60', d61_90: '61–90', d90_plus: 'Over 90' };

export default async function BillsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!canBills(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const orgId = s.actor.organisationId;
  const [rows, aged, sups] = await Promise.all([
    withOrg((tx) => tx.select({ b: supplierBills, supplier: suppliers.name }).from(supplierBills).innerJoin(suppliers, eq(suppliers.id, supplierBills.supplierId)).orderBy(desc(supplierBills.id)).limit(200), orgId),
    withOrg((tx) => agedPayables(tx), orgId),
    listSuppliers(orgId),
  ]);
  const pay = can(s.actor, 'supplier.bill_pay');

  return (
    <>
      <h1>{tr('Supplier bills')}</h1>
      <p className="adm-muted">{tr('Each bill is checked against what was ordered and what arrived. A bill that doesn’t match can’t be paid until the Owner or Accountant accepts the difference.')}</p>
      <Flash {...await searchParams} />

      <h2>{tr('What we owe')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Supplier')}</th><th>{tr('Currency')}</th>{BUCKETS.map((b) => <th key={b} className="adm-num">{tr.msg(BUCKET_LABEL[b])}</th>)}<th className="adm-num">{tr('Total')}</th><th className="adm-num">{tr('USD (costed)')}</th></tr></thead>
          <tbody>
            {aged.map((a) => (
              <tr key={`${a.code}${a.currency}`}>
                <td>{a.supplier}</td><td>{a.currency}</td>
                {BUCKETS.map((b) => <td key={b} className={`adm-num ${b === 'd90_plus' && a[b] > 0 ? 'adm-neg' : ''}`}>{a[b] ? money(a[b], a.currency) : ''}</td>)}
                <td className="adm-num"><b>{money(a.total, a.currency)}</b></td>
                <td className="adm-num">{money(a.usd)}</td>
              </tr>
            ))}
            {!aged.length && <EmptyRows cols={9}>{tr('Nothing owed.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      <div className="adm-between" style={{ marginTop: 24 }}>
        <h2 style={{ margin: 0 }}>{tr('Bills and credits')}</h2>
        {pay && (
          <form className="adm-row" action="/admin/purchasing/bills/new">
            <select name="supplier" aria-label={tr('Supplier for a bill without a purchase order')}>{sups.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <button className="adm-btn ghost">{tr('Bill without an order')}</button>
          </form>
        )}
      </div>
      <p className="adm-muted">{tr('For goods on a purchase order, open the order and choose “Record the supplier’s bill”.')}</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Supplier')}</th><th>{tr('Their ref')}</th><th>{tr('Date')}</th><th>{tr('Due')}</th><th className="adm-num">{tr('Total')}</th><th className="adm-num">{tr('Left to pay')}</th><th>{tr('Check')}</th><th>{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ b, supplier }) => (
              <tr key={b.id}>
                <td><a href={`/admin/purchasing/bills/${b.id}`}>{b.number}</a>{b.kind === 'credit' && <div className="adm-sub">{tr('credit note')}</div>}</td>
                <td>{supplier}</td>
                <td>{b.supplierRef}</td>
                <td>{fmtDay(b.billDate, tr.lang)}</td>
                <td>{b.kind === 'bill' ? b.dueDate : ''}</td>
                <td className="adm-num">{money(b.kind === 'credit' ? -b.total : b.total, b.currency)}</td>
                <td className="adm-num">{b.status === 'void' ? '' : money(b.total - b.paid, b.currency)}</td>
                <td>{b.kind === 'bill' && b.poId ? <span className={`adm-pill ${MATCH_PILL[b.match]}`}>{tr.msg(b.match)}</span> : ''}</td>
                <td><span className={`adm-pill ${BILL_PILL[b.status] ?? ''}`}>{tr.msg(label(b.status))}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={9}>{tr('No bills yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
