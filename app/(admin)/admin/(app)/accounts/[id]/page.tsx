import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companyWithDocs, statement } from '@/modules/customers/service';
import { addDays, diliDay } from '@/modules/platform/fx';
import { createInvoiceAction, creditNoteAction, customerPaymentAction, releaseHoldAction, updateCompanyAction, voidInvoiceAction } from '../../purchasing/actions';
import { label, money } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { canAccounts } from '../../access';
import { CompanyFields } from '../page';
import { fmtDay } from '../../data';

export const metadata: Metadata = { title: 'Account' };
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

  return (
    <>
      <p><a href="/admin/accounts">← Accounts</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{c.name}</h1><div className="adm-sub">{c.code} · {c.type} · {c.paymentTermsDays} days · {c.creditLimitCents ? `limit ${money(c.creditLimitCents)}` : 'no credit limit'}</div></div>
        <div style={{ textAlign: 'right' }}><div className="adm-sub">Balance</div><b style={{ fontSize: 25 }}>{money(balance)}</b></div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {hold.held && <p className="adm-msg bad">On hold: {hold.reason}. New invoices on terms are refused.</p>}
      {!hold.held && c.holdOverrideUntil && c.holdOverrideUntil >= today && <p className="adm-msg info">Hold released until {c.holdOverrideUntil}.</p>}
      {hold.held && can(s.actor, 'credit.release') && (
        <form action={releaseHoldAction} className="adm-row" style={{ marginBottom: 16 }}>
          <input type="hidden" name="companyId" value={id} />
          <input name="note" required placeholder="Why it’s released" aria-label="Why the hold is released" style={{ width: 300 }} />
          <button className="adm-btn">Release hold</button>
        </form>
      )}

      <h2>Invoices</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Issued</th><th>Due</th><th>Their PO</th><th className="adm-num">Total</th><th className="adm-num">Left to pay</th><th>Status</th>{canInvoice && <th />}</tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td>{i.number}</td><td>{fmtDay(i.issuedOn)}</td>
                <td className={i.dueOn < today && ['open', 'part_paid'].includes(i.status) ? 'adm-neg' : ''}>{fmtDay(i.dueOn)}</td>
                <td>{i.customerPo}</td>
                <td className="adm-num">{money(i.totalCents)}</td>
                <td className="adm-num">{i.status === 'void' ? '' : money(i.totalCents - i.paidCents)}</td>
                <td><span className={`adm-pill ${INV_PILL[i.status] ?? ''}`}>{label(i.status)}</span></td>
                {canInvoice && (
                  <td>{i.paidCents === 0 && i.status !== 'void' && (
                    <form action={voidInvoiceAction} className="adm-row">
                      <input type="hidden" name="companyId" value={id} /><input type="hidden" name="invoiceId" value={i.id} />
                      <input name="reason" required placeholder="Reason" aria-label="Why it is void" style={{ width: 140 }} />
                      <button className="adm-btn ghost small">Void</button>
                    </form>
                  )}</td>
                )}
              </tr>
            ))}
            {!invoices.length && <tr><td colSpan={8} className="adm-muted">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {canInvoice && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Raise an invoice</h3>
          <form action={createInvoiceAction}>
            <input type="hidden" name="companyId" value={id} />
            <div className="adm-filters"><label>Their PO <input name="customerPo" /></label><label className="grow">Note <input name="note" /></label></div>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="adm-filters" style={{ marginTop: 8 }}>
                <input className="grow" name={`desc_${i}`} placeholder={i ? 'Another line' : 'Description'} aria-label={`Line ${i + 1} description`} required={i === 0} />
                <input name={`lot_${i}`} placeholder="Lot" aria-label={`Line ${i + 1} lot`} style={{ width: 120 }} />
                <input name={`qty_${i}`} type="number" min={1} placeholder="Qty" aria-label={`Line ${i + 1} quantity`} style={{ width: 80 }} />
                <input name={`price_${i}`} inputMode="decimal" placeholder="Unit $" aria-label={`Line ${i + 1} unit price`} style={{ width: 110 }} />
              </div>
            ))}
            <button className="adm-btn" style={{ marginTop: 12 }}>Raise invoice</button>
          </form>
        </section>
      )}

      {canInvoice && (
        <div className="adm-filters" style={{ marginTop: 16, alignItems: 'stretch' }}>
          <section className="adm-card grow">
            <h3 style={{ marginTop: 0 }}>Record a payment</h3>
            <form action={customerPaymentAction} className="adm-filters">
              <input type="hidden" name="companyId" value={id} />
              <label>Received <input name="receivedOn" type="date" max={today} defaultValue={today} /></label>
              <label>Amount ($) <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label>Method <select name="method"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option></select></label>
              <label className="grow">Reference <input name="reference" /></label>
              <button className="adm-btn">Record payment</button>
            </form>
            <p className="adm-sub">Paid against the oldest invoices first; anything left stays on the account.</p>
          </section>
          <section className="adm-card grow">
            <h3 style={{ marginTop: 0 }}>Issue a credit note</h3>
            <form action={creditNoteAction} className="adm-filters">
              <input type="hidden" name="companyId" value={id} />
              <label>Against <select name="invoiceId"><option value="">The account</option>{invoices.filter((i) => ['open', 'part_paid'].includes(i.status)).map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}</select></label>
              <label>Amount ($) <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label className="grow">Reason <input name="reason" required /></label>
              <button className="adm-btn">Issue credit note</button>
            </form>
          </section>
        </div>
      )}

      <div className="adm-between" style={{ marginTop: 24 }}>
        <h2 style={{ margin: 0 }}>Statement</h2>
        <form className="adm-row">
          <input name="from" type="date" defaultValue={from} aria-label="From" style={{ width: 160 }} />
          <input name="to" type="date" defaultValue={to} aria-label="To" style={{ width: 160 }} />
          <button className="adm-btn ghost">Show</button>
        </form>
      </div>
      <div className="adm-table-wrap" style={{ marginTop: 12 }}>
        <table className="adm-table">
          <thead><tr><th>Date</th><th>Document</th><th>Detail</th><th className="adm-num">Charged</th><th className="adm-num">Paid or credited</th><th className="adm-num">Balance</th></tr></thead>
          <tbody>
            <tr><td>{from}</td><td colSpan={4}>Opening balance</td><td className="adm-num">{money(st.opening)}</td></tr>
            {st.rows.map((r) => (
              <tr key={`${r.type}${r.number}`}>
                <td>{fmtDay(r.date)}</td><td>{r.number}<div className="adm-sub">{label(r.type)}</div></td><td>{label(r.detail)}</td>
                <td className="adm-num">{r.debit ? money(r.debit) : ''}</td><td className="adm-num">{r.credit ? money(r.credit) : ''}</td><td className="adm-num">{money(r.balance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>{to}</td><td colSpan={4}><b>Closing balance</b></td><td className="adm-num"><b>{money(st.closing)}</b></td></tr></tfoot>
        </table>
      </div>

      {canInvoice && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Details</h2>
          <form action={updateCompanyAction} className="adm-filters">
            <input type="hidden" name="id" value={id} />
            <CompanyFields c={c} />
            <label>Status <select name="status" defaultValue={c.status}><option value="applied">Applied</option><option value="approved">Approved</option><option value="suspended">Suspended</option></select></label>
            <button className="adm-btn">Save changes</button>
          </form>
        </section>
      )}
    </>
  );
}
