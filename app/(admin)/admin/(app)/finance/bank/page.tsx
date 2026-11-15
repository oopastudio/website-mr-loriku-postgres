import type { Metadata } from 'next';
import { and, desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, contactFields } from '@/lib/permissions';
import { bankLines } from '@/modules/finance/schema';
import { settings } from '@/modules/platform/schema';
import { orders, payments } from '@/modules/sales/schema';
import { ignoreAction, importStatementAction, markReceivedAction, matchAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Bank transfers') };
}
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

export default async function BankPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  const contact = contactFields(s.actor);
  if (!can(s.actor, 'bank.match')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [lines, waiting, [acc]] = await Promise.all([
    withOrg((tx) => tx.select().from(bankLines).where(eq(bankLines.status, 'unmatched')).orderBy(desc(bankLines.postedOn)).limit(200), orgId),
    withOrg((tx) => tx.select({ p: payments, number: orders.number, orderId: orders.id, customer: orders.customerName, phone: orders.customerPhone }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(eq(payments.status, 'awaiting'), eq(payments.method, 'bank_transfer'))).orderBy(desc(payments.createdAt)).limit(200), orgId),
    withOrg((tx) => tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'bank_accounts')), orgId),
  ]);
  const accounts = (acc?.value as string[] | undefined) ?? ['BNCTL', 'Mandiri'];
  const tr = await staffTr();

  return (
    <>
      <h1>{tr('Bank transfers')}</h1>
      <p className="adm-muted">{tr('Transfers taken without proof wait here with the sale number as the reference. Import the bank statement and lines with that number and the exact amount match on their own; match the rest by hand.')}</p>
      <Flash {...await searchParams} />
      <form className="adm-filters adm-card" action={importStatementAction} style={{ padding: 16 }}>
        <label>{tr('Account')}<select name="account">{accounts.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="grow">{tr('Statement (CSV)')} <input type="file" name="file" accept=".csv,text/csv" required /></label>
        <button className="adm-btn">{tr('Import')}</button>
      </form>

      <div className="adm-two">
        <section>
          <h2>{tr('Unmatched bank lines ({n})', { n: lines.length })}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Date')}</th><th>{tr('Description')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Match to')}</th></tr></thead>
              <tbody>
                {lines.map((l) => {
                  const same = waiting.filter((w) => w.p.amountCents === l.amountCents);
                  return (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{l.postedOn}<div className="adm-sub">{l.account}</div></td>
                      <td className="adm-wrap">{l.description}{l.reference && <div className="adm-sub">{tr('Ref {reference}', { reference: l.reference })}</div>}</td>
                      <td className="adm-num">{money(l.amountCents)}</td>
                      <td>
                        <form action={matchAction} className="adm-row" style={{ flexWrap: 'nowrap' }}>
                          <input type="hidden" name="lineId" value={l.id} />
                          <select name="paymentId" required defaultValue="" style={{ minWidth: 170 }} aria-label={tr('Waiting transfer')}>
                            <option value="" disabled>{same.length ? tr('Same amount…') : tr('No transfer this amount')}</option>
                            {same.map((w) => <option key={w.p.id} value={w.p.id}>{w.number}{w.customer ? ` · ${w.customer}` : ''}</option>)}
                          </select>
                          <button className="adm-btn small" disabled={!same.length}>{tr('Match')}</button>
                        </form>
                        <form action={ignoreAction} className="adm-row" style={{ marginTop: 8, flexWrap: 'nowrap' }}>
                          <input type="hidden" name="lineId" value={l.id} />
                          <input name="note" placeholder={tr('Not a sale? Say why')} style={{ minWidth: 170 }} aria-label={tr('Why ignore this line')} />
                          <button className="adm-btn ghost small">{tr('Set aside')}</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
                {!lines.length && <EmptyRows cols={4}>{tr('Nothing unmatched.')}</EmptyRows>}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h2>{tr('Waiting for a transfer ({n})', { n: waiting.length })}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Sale')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Received?')}</th></tr></thead>
              <tbody>
                {waiting.map((w) => (
                  <tr key={w.p.id}>
                    <td><a href={`/admin/orders/${w.orderId}`}>{w.number}</a><div className="adm-sub">{fmtDate(w.p.createdAt, tr.lang)}{w.customer && ` · ${w.customer}`}{contact.phone && w.phone && ` · ${phone(w.phone)}`}</div></td>
                    <td className="adm-num">{money(w.p.amountCents)}</td>
                    <td>
                      <form action={markReceivedAction} className="adm-row" style={{ flexWrap: 'nowrap' }}>
                        <input type="hidden" name="paymentId" value={w.p.id} />
                        <input name="reference" placeholder={tr('Bank reference')} required style={{ width: 130 }} aria-label={tr('Bank reference')} />
                        <button className="adm-btn ghost small">{tr('Received')}</button>
                      </form>
                    </td>
                  </tr>
                ))}
                {!waiting.length && <EmptyRows cols={3}>{tr('No transfers waiting.')}</EmptyRows>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
