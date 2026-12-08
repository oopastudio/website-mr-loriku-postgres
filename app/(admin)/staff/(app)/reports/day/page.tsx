import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { daySummary } from '@/modules/reporting/service';
import { NotAllowed } from '../../NotAllowed';
import { reportAccess } from '../access';
import { fmtDay } from '../../data';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('End of day') };
}
const money = (c: number | string) => `${Number(c) < 0 ? '−' : ''}$${(Math.abs(Number(c)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; // thousands separators (29 Nov test, R2-L6)
const TENDER: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', wallet: 'Mobile wallet', store_credit: 'Store credit' };

// The end-of-day summary (spec section 12): what the Owner receives at closing, for any day.
export default async function DayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const s = await requireStaff();
  if (!reportAccess(s.actor).keys.includes('day')) return <NotAllowed />;
  const tr = await staffTr();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
  const q = (await searchParams).date;
  const day = q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : today;
  const d = await withOrg((tx) => daySummary(tx, day), s.actor.organisationId);
  const card = (label: string, value: string, note?: string, bad?: boolean) => (
    <div className={`adm-stat-card${bad ? ' bad' : ''}`}><span>{label}</span><b>{value}</b>{note && <small>{note}</small>}</div>
  );
  return (
    <>
      <p><a className="adm-back" href="/staff/reports">{tr('Back')}</a></p>
      <div className="adm-between">
        <h1 style={{ margin: 0 }}>{tr('End of day')}</h1>
        <form className="adm-row"><input type="date" name="date" defaultValue={day} aria-label={tr('Day')} /><button className="adm-btn ghost small">{tr('Show')}</button></form>
      </div>
      <p className="adm-muted">{tr.lang === 'tet' ? fmtDay(day, tr.lang) : new Date(`${day}T00:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. {tr('Sent to the Owner each evening at closing time.')}</p>
      <div className="adm-stats" style={{ marginBottom: 24 }}>
        {card(tr('Sales'), money(d.sales.total), `${d.sales.orders === 1 ? tr('{n} sale', { n: d.sales.orders }) : tr('{n} sales', { n: d.sales.orders })} · ${tr('net {amount}', { amount: money(d.sales.net) })}`)}
        {card(tr('Discounts'), money(d.sales.discounts))}
        {card(tr('Cash'), d.cashDiscrepancy === 0 ? tr('Balanced') : money(d.cashDiscrepancy), `${d.sessions.length === 1 ? tr('{n} session', { n: d.sessions.length }) : tr('{n} sessions', { n: d.sessions.length })}${d.sessions.some((x) => x.status === 'open') ? tr(', one still open') : ''}`, d.cashDiscrepancy < 0)}
        {card(tr('Voids'), String(d.voids.n), d.voids.n ? money(d.voids.amount) : undefined, d.voids.n > 0)}
        {card(tr('Stock below zero'), String(d.negativeStock), tr('Items to count'), d.negativeStock > 0)}
        {card(tr('Lots expiring in 30 days'), String(d.expiringIn30Days), undefined, d.expiringIn30Days > 0)}
      </div>
      <div className="adm-two">
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Payments by tender')}</h2>
          {d.tenders.map((t) => <div key={`${t.method}${t.status}`} className="adm-between" style={{ marginBottom: 4 }}><span>{TENDER[t.method] ? tr.msg(TENDER[t.method]) : t.method}{t.status !== 'captured' && <span className="adm-sub"> · {tr.msg(t.status)}</span>}</span><b>{money(t.amount)}</b></div>)}
          {!d.tenders.length && <p className="adm-muted">{tr('No payments.')}</p>}
        </div>
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Approvals')}</h2>
          {d.approvals.map((a) => <div key={`${a.type}${a.status}`} className="adm-between"><span>{statusLabel(tr, a.type)} · {statusLabel(tr, a.status)}</span><b>{a.n}</b></div>)}
          {!d.approvals.length && <p className="adm-muted">{tr('None.')}</p>}
          <h2>{tr('Cash sessions')}</h2>
          {d.sessions.map((x) => <div key={x.id} className="adm-between"><a href={`/staff/cash-sessions/${x.id}`}>{x.number}</a><span>{x.status === 'open' ? tr('open') : x.discrepancy ? money(x.discrepancy) : tr('balanced')}</span></div>)}
          {!d.sessions.length && <p className="adm-muted">{tr('None.')}</p>}
        </div>
      </div>
    </>
  );
}
