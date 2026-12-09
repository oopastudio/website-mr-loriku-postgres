import type { Metadata } from 'next';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, contactFields } from '@/lib/permissions';
import { bankLines } from '@/modules/finance/schema';
import { settings } from '@/modules/platform/schema';
import { orders, paymentPhotos, payments } from '@/modules/sales/schema';
import { ignoreAction, importStatementAction, markReceivedAction, matchAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay } from '../../data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Bank transfers') };
}
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SHOWN = 200;
// A wallet payment with no reference waits too, so it can be marked received here (QA loop 2026-12-03, B5-5)
const awaitingTransfer = and(eq(payments.status, 'awaiting'), inArray(payments.method, ['bank_transfer', 'wallet']));

export default async function BankPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; confirm?: string; ref?: string }> }) {
  const s = await requireStaff();
  const contact = contactFields(s.actor);
  if (!can(s.actor, 'bank.match')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const sp = await searchParams;
  const [lines, waiting, [acc], [counts]] = await Promise.all([
    withOrg((tx) => tx.select().from(bankLines).where(eq(bankLines.status, 'unmatched')).orderBy(desc(bankLines.postedOn)).limit(SHOWN), orgId),
    withOrg((tx) => tx.select({ p: payments, number: orders.number, orderId: orders.id, customer: orders.customerName, phone: orders.customerPhone }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .where(awaitingTransfer).orderBy(desc(payments.createdAt)).limit(SHOWN), orgId),
    withOrg((tx) => tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'bank_accounts')), orgId),
    // The headings show the true counts, not the length of the shortened lists (29 Nov test, Low)
    withOrg(async (tx) => {
      const [l] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(bankLines).where(eq(bankLines.status, 'unmatched'));
      const [w] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(payments).where(awaitingTransfer);
      return [{ lines: l.n, waiting: w.n }];
    }, orgId),
  ]);
  // Every waiting transfer with the same amount as a shown line, not only the newest few (29 Nov test, Low)
  const amounts = [...new Set(lines.map((l) => l.amountCents))];
  // Slip photos the cashier took, to check against the statement (Han, 9 Dec 2026)
  const withPhoto = new Set(waiting.length ? (await withOrg((tx) => tx.select({ id: paymentPhotos.paymentId }).from(paymentPhotos).where(inArray(paymentPhotos.paymentId, waiting.map((w) => w.p.id))), orgId)).map((r) => r.id) : []);
  const sameAmount = amounts.length ? await withOrg((tx) => tx.select({ id: payments.id, amount: payments.amountCents, number: orders.number, customer: orders.customerName }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
    .where(and(awaitingTransfer, inArray(payments.amountCents, amounts))).orderBy(desc(payments.createdAt)), orgId) : [];
  const accounts = (acc?.value as string[] | undefined) ?? ['BNCTL', 'Mandiri'];
  const tr = await staffTr();
  const confirmId = Number(sp.confirm) || null;

  return (
    <>
      <h1>{tr('Bank transfers')}</h1>
      <p className="adm-muted">{tr('Transfers taken without proof wait here with the sale number as the reference. Import the bank statement and lines with that number and the exact amount match on their own; match the rest by hand.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      <form className="adm-filters adm-card" action={importStatementAction} style={{ padding: 16 }}>
        <label>{tr('Account')}<select name="account">{accounts.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label className="grow">{tr('Statement (CSV)')} <input type="file" name="file" accept=".csv,text/csv" required /></label>
        <button className="adm-btn">{tr('Import')}</button>
      </form>

      <div className="adm-two adm-two-wide">
        <section>
          <h2>{tr('Unmatched bank lines ({n})', { n: counts.lines.toLocaleString() })}</h2>
          {counts.lines > lines.length && <p className="adm-sub">{tr('Showing the newest {n}.', { n: lines.length })}</p>}
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Date')}</th><th>{tr('Description')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Match to')}</th></tr></thead>
              <tbody>
                {lines.map((l) => {
                  const same = sameAmount.filter((w) => w.amount === l.amountCents);
                  return (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDay(l.postedOn, tr.lang)}<div className="adm-sub">{l.account}</div></td>
                      <td className="adm-wrap">{l.description}{l.reference && <div className="adm-sub">{tr('Ref {reference}', { reference: l.reference })}</div>}</td>
                      <td className="adm-num">{money(l.amountCents)}</td>
                      <td>
                        <form action={matchAction} className="adm-row" style={{ flexWrap: 'wrap' }}>
                          <input type="hidden" name="lineId" value={l.id} />
                          {same.length > 0 && (
                            <select name="paymentId" defaultValue="" style={{ minWidth: 170 }} aria-label={tr('Waiting transfer')}>
                              <option value="">{tr('Same amount…')}</option>
                              {same.map((w) => <option key={w.id} value={w.id}>{w.number}{w.customer ? ` · ${w.customer}` : ''}</option>)}
                            </select>
                          )}
                          <input name="sales" placeholder={same.length ? tr('or sale numbers') : tr('Sale numbers, e.g. two sales')} aria-label={tr('Sale numbers this transfer pays, separated by commas')} style={{ minWidth: 170 }} />
                          <button className="adm-btn small">{tr('Match')}</button>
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
          <p className="adm-sub">{tr('One transfer that pays several sales: type their numbers, separated by commas. Their amounts must add up to the bank line.')}</p>
        </section>
        <section>
          <h2>{tr('Waiting for a transfer ({n})', { n: counts.waiting.toLocaleString() })}</h2>
          {counts.waiting > waiting.length && <p className="adm-sub">{tr('Showing the newest {n}.', { n: waiting.length })}</p>}
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Sale')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Received?')}</th></tr></thead>
              <tbody>
                {waiting.map((w) => (
                  <tr key={w.p.id}>
                    <td><a href={`/staff/orders/${w.orderId}`}>{w.number}</a><div className="adm-sub">{fmtDate(w.p.createdAt, tr.lang)}{w.customer && ` · ${w.customer}`}{contact.phone && w.phone && ` · ${phone(w.phone)}`}</div>{withPhoto.has(w.p.id) && <a href={`/staff/payments/${w.p.id}/photo`} target="_blank" rel="noopener" className="adm-sub">{tr('Slip photo')}</a>}</td>
                    <td className="adm-num">{money(w.p.amountCents)}</td>
                    <td>
                      <form action={markReceivedAction} className="adm-row" style={{ flexWrap: 'wrap' }}>
                        <input type="hidden" name="paymentId" value={w.p.id} />
                        <input name="reference" placeholder={tr('Bank reference')} required style={{ width: 130 }} aria-label={tr('Bank reference')} defaultValue={confirmId === w.p.id ? sp.ref : undefined} />
                        {confirmId === w.p.id && <label className="adm-check"><input type="checkbox" name="confirmReused" value="1" required /> {tr('It’s a different payment')}</label>}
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
