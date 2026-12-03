import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { phone as fmtPhone } from '@/lib/format';
import { can } from '@/lib/permissions';
import { companyWithDocs, statement } from '@/modules/customers/service';
import { addDays, diliDay } from '@/modules/platform/fx';
import { applyAccountCreditAction, createInvoiceAction, creditNoteAction, customerPaymentAction, releaseHoldAction, setCompanyCreditAction, updateCompanyAction, voidInvoiceAction } from '../../purchasing/actions';
import { label, money } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { canAccounts } from '../../access';
import { CompanyFields } from '../CompanyFields';
import { fmtDay } from '../../data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Account') };
}
const INV_PILL: Record<string, string> = { open: 'warn', part_paid: 'warn', paid: 'ok', void: '' };
const isDay = (d?: string) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canAccounts(s.actor)) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const today = diliDay();
  const from = isDay(sp.from) ? sp.from! : `${addDays(today, -90)}`;
  const to = isDay(sp.to) ? sp.to! : today;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const d = await companyWithDocs(tx, id);
    return d && { ...d, st: await statement(tx, id, from, to) };
  }, orgId);
  if (!data) notFound();
  const { company: c, invoices, balance, hold, st } = data;
  const canInvoice = can(s.actor, 'invoice.create');
  // What open invoices take; a payment above it stays on the account (29 Nov test, R2-M6)
  const openInvoices = invoices.filter((i) => ['open', 'part_paid'].includes(i.status));
  const owedOnInvoices = openInvoices.reduce((n, i) => n + i.totalCents - i.paidCents, 0);
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/admin/accounts">{tr('Back')}</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{c.name}</h1><div className="adm-sub">{c.code} · {tr.msg(c.type)} · {c.creditLimitCents ? <>{tr('{n} days', { n: c.paymentTermsDays })} · {tr('limit {amount}', { amount: money(c.creditLimitCents) })}</> : tr('can’t buy on account: pays on order')}</div>{/* (QA loop 2026-12-03, SO3-5) */}</div>
        <div style={{ textAlign: 'right' }}><div className="adm-sub">{tr('Balance')}</div><b style={{ fontSize: 25 }}>{money(balance)}</b></div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {hold.held && <p className="adm-msg bad">{tr('On hold: {reason}. New invoices on terms are refused.', { reason: tr.msg(hold.reason ?? '') })}</p>}
      {!hold.held && c.holdOverrideUntil && c.holdOverrideUntil >= today && <p className="adm-msg info">{tr('Hold released until {date}.', { date: fmtDay(c.holdOverrideUntil, tr.lang) })}</p>}
      {hold.held && can(s.actor, 'credit.release') && (
        <form action={releaseHoldAction} className="adm-row" style={{ marginBottom: 16 }}>
          <input type="hidden" name="companyId" value={id} />
          <input name="note" required placeholder={tr('Why it’s released')} aria-label={tr('Why the hold is released')} style={{ width: 300 }} />
          <button className="adm-btn">{tr('Release hold')}</button>
        </form>
      )}

      <h2>{tr('Invoices')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('Issued')}</th><th>{tr('Due')}</th><th>{tr('Their PO')}</th><th className="adm-num">{tr('Total')}</th><th className="adm-num">{tr('Left to pay')}</th><th>{tr('Status')}</th>{canInvoice && <th />}</tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td>{i.number} <a href={`/admin/invoices/${i.id}/pdf`} target="_blank" rel="noopener" className="adm-sub">PDF</a></td><td>{fmtDay(i.issuedOn, tr.lang)}</td>
                <td className={i.dueOn < today && ['open', 'part_paid'].includes(i.status) ? 'adm-neg' : ''}>{fmtDay(i.dueOn, tr.lang)}</td>
                <td>{i.customerPo}</td>
                <td className="adm-num">{money(i.totalCents)}</td>
                <td className="adm-num">{i.status === 'void' ? '' : money(i.totalCents - i.paidCents)}</td>
                <td><span className={`adm-pill ${INV_PILL[i.status] ?? ''}`}>{tr.msg(label(i.status))}</span></td>
                {canInvoice && (
                  <td>{i.paidCents === 0 && i.status !== 'void' && (
                    <form action={voidInvoiceAction} className="adm-row">
                      <input type="hidden" name="companyId" value={id} /><input type="hidden" name="invoiceId" value={i.id} />
                      <input name="reason" required placeholder={tr('Reason')} aria-label={tr('Why it is void')} style={{ width: 140 }} />
                      <button className="adm-btn ghost small">{tr('Void')}</button>
                    </form>
                  )}</td>
                )}
              </tr>
            ))}
            {!invoices.length && <EmptyRows cols={8}>{tr('No invoices yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {/* Credit on the account can settle open invoices (QA loop 2026-12-03, L1 F-7) */}
      {canInvoice && openInvoices.length > 0 && owedOnInvoices > balance && (
        <form action={applyAccountCreditAction} className="adm-row" style={{ marginTop: 8 }}>
          <input type="hidden" name="companyId" value={id} />
          <span className="adm-sub">{tr('{amount} of credit is on the account and not yet used against these invoices.', { amount: money(owedOnInvoices - balance) })}</span>
          <button className="adm-btn small">{tr('Apply credit to open invoices')}</button>
        </form>
      )}

      {canInvoice && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tr('Raise an invoice')}</h3>
          <form action={createInvoiceAction}>
            <input type="hidden" name="companyId" value={id} />
            <div className="adm-filters"><label>{tr('Their PO')} <input name="customerPo" /></label><label className="grow">{tr('Note')} <input name="note" /></label></div>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="adm-filters" style={{ marginTop: 8 }}>
                <input className="grow" name={`desc_${i}`} placeholder={i ? tr('Another line') : tr('Description')} aria-label={tr('Line {n} description', { n: i + 1 })} required={i === 0} />
                <input name={`lot_${i}`} placeholder={tr('Lot')} aria-label={tr('Line {n} lot', { n: i + 1 })} style={{ width: 120 }} />
                <input name={`qty_${i}`} type="number" min={1} placeholder={tr('Qty')} aria-label={tr('Line {n} quantity', { n: i + 1 })} style={{ width: 80 }} />
                <input name={`price_${i}`} inputMode="decimal" placeholder={tr('Unit $')} aria-label={tr('Line {n} unit price', { n: i + 1 })} style={{ width: 110 }} />
              </div>
            ))}
            <button className="adm-btn" style={{ marginTop: 12 }}>{tr('Raise invoice')}</button>
          </form>
        </section>
      )}

      {canInvoice && (
        <div className="adm-filters" style={{ marginTop: 16, alignItems: 'stretch' }}>
          <section className="adm-card grow">
            <h3 style={{ marginTop: 0 }}>{tr('Record a payment')}</h3>
            <form action={customerPaymentAction} className="adm-filters">
              <input type="hidden" name="companyId" value={id} /><input type="hidden" name="key" value={randomUUID()} />
              <label>{tr('Received')} <input name="receivedOn" type="date" max={today} defaultValue={today} /></label>
              <label>{tr('Amount ($)')} <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label>{tr('Method')} <select name="method"><option value="bank_transfer">{tr('Bank transfer')}</option><option value="cash">{tr('Cash')}</option><option value="card">{tr('Card')}</option></select></label>
              <label className="grow">{tr('Reference')} <input name="reference" /></label>
              <label className="adm-check"><input type="checkbox" name="separate" value="1" /> {tr('It’s a separate payment (same amount and reference as an earlier one)')}</label>
              <button className="adm-btn">{tr('Record payment')}</button>
            </form>
            <p className="adm-sub">{tr('Paid against the oldest invoices first; anything left stays on the account.')} {tr('Open invoices come to {amount}: anything paid above that stays on the account as credit.', { amount: money(owedOnInvoices) })}</p>
          </section>
          <section className="adm-card grow">
            <h3 style={{ marginTop: 0 }}>{tr('Issue a credit note')}</h3>
            <form action={creditNoteAction} className="adm-filters">
              <input type="hidden" name="companyId" value={id} />
              <label>{tr('Against')} <select name="invoiceId"><option value="">{tr('The account')}</option>{openInvoices.map((i) => <option key={i.id} value={i.id}>{tr('{number} · {amount} left', { number: i.number, amount: money(i.totalCents - i.paidCents) })}</option>)}</select></label>
              <label>{tr('Amount ($)')} <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label className="grow">{tr('Reason')} <input name="reason" required /></label>
              <button className="adm-btn">{tr('Issue credit note')}</button>
            </form>
          </section>
        </div>
      )}

      <div className="adm-between" style={{ marginTop: 24 }}>
        <h2 style={{ margin: 0 }}>{tr('Statement')}</h2>
        <form className="adm-row">
          <input name="from" type="date" defaultValue={from} aria-label={tr('From')} style={{ width: 160 }} />
          <input name="to" type="date" defaultValue={to} aria-label={tr('To')} style={{ width: 160 }} />
          <button className="adm-btn ghost">{tr('Show')}</button>
        </form>
      </div>
      <div className="adm-table-wrap" style={{ marginTop: 12 }}>
        <table className="adm-table">
          <thead><tr><th>{tr('Date')}</th><th>{tr('Document')}</th><th>{tr('Detail')}</th><th className="adm-num">{tr('Charged')}</th><th className="adm-num">{tr('Paid or credited')}</th><th className="adm-num">{tr('Balance')}</th></tr></thead>
          <tbody>
            <tr><td>{fmtDay(from, tr.lang)}</td><td colSpan={4}>{tr('Opening balance')}</td><td className="adm-num">{money(st.opening)}</td></tr>
            {st.rows.map((r) => (
              <tr key={`${r.type}${r.number}`}>
                <td>{fmtDay(r.date, tr.lang)}</td><td>{r.number}<div className="adm-sub">{tr.msg(label(r.type))}</div></td><td>{label(r.detail)}</td>
                <td className="adm-num">{r.debit ? money(r.debit) : ''}</td><td className="adm-num">{r.credit ? money(r.credit) : ''}</td><td className="adm-num">{money(r.balance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>{fmtDay(to, tr.lang)}</td><td colSpan={4}><b>{tr('Closing balance')}</b></td><td className="adm-num"><b>{money(st.closing)}</b></td></tr></tfoot>
        </table>
      </div>

      {/* Details are saved with account.approve, terms and limit with credit.manage; otherwise they are only shown (29 Nov test, Low) */}
      {canInvoice && !can(s.actor, 'account.approve') && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
          <dl className="adm-po-facts">
            <div><dt>{tr('Phone')}</dt><dd>{fmtPhone(c.phone) || '—'}</dd></div>
            <div><dt>{tr('Email')}</dt><dd>{c.email || '—'}</dd></div>
            <div><dt>{tr('Tax number')}</dt><dd>{c.taxNumber || '—'}</dd></div>
            <div><dt>{tr('Address')}</dt><dd>{c.address || '—'}</dd></div>
            <div><dt>{tr('Status')}</dt><dd>{tr.msg(c.status)}</dd></div>
          </dl>
          <p className="adm-sub" style={{ marginBottom: 0 }}>{tr('A Manager or the Owner changes these details.')}</p>
        </section>
      )}
      {/* The Accountant has credit.manage but not account.approve: terms and limit get their own form (QA loop 2026-12-03, B4-11) */}
      {can(s.actor, 'credit.manage') && !can(s.actor, 'account.approve') && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Terms and credit limit')}</h2>
          <form action={setCompanyCreditAction} className="adm-filters">
            <input type="hidden" name="id" value={id} />
            <label>{tr('Terms (days)')} <input name="termsDays" inputMode="numeric" defaultValue={c.paymentTermsDays} style={{ width: 96 }} /></label>
            <label>{tr('Credit limit ($)')} <small>{tr('Blank or 0: can’t buy on account')}</small><input name="creditLimit" inputMode="decimal" defaultValue={c.creditLimitCents ? (c.creditLimitCents / 100).toFixed(2) : ''} style={{ width: 130 }} /></label>
            <button className="adm-btn">{tr('Save changes')}</button>
          </form>
        </section>
      )}
      {can(s.actor, 'account.approve') && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
          <form action={updateCompanyAction} className="adm-filters">
            <input type="hidden" name="id" value={id} />
            <CompanyFields c={c} credit={can(s.actor, 'credit.manage')} />
            <label>{tr('Status')} <select name="status" defaultValue={c.status}><option value="applied">{tr('Applied')}</option><option value="approved">{tr('Approved')}</option><option value="suspended">{tr('Suspended')}</option></select></label>
            <button className="adm-btn">{tr('Save changes')}</button>
          </form>
        </section>
      )}
    </>
  );
}
