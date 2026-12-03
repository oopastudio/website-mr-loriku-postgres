import type { Metadata } from 'next';
import { asc, desc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import { currencies, exchangeRates } from '@/modules/platform/schema';
import { setCurrencyAction, setRateAction } from '../../purchasing/actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay } from '../../data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Exchange rates') };
}

export default async function RatesPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'cost.edit') && !can(s.actor, 'settings.manage')) return <NotAllowed />;
  const orgId = s.actor.organisationId;
  const [curs, rates] = await Promise.all([
    withOrg((tx) => tx.select().from(currencies).orderBy(asc(currencies.code)), orgId),
    withOrg((tx) => tx.select().from(exchangeRates).orderBy(desc(exchangeRates.rateDate), asc(exchangeRates.currency)).limit(120), orgId),
  ]);
  const foreign = curs.filter((c) => c.enabled && c.code !== 'USD');
  const latest = new Map<string, (typeof rates)[number]>();
  for (const r of rates) if (!latest.has(r.currency)) latest.set(r.currency, r);
  const today = diliDay();
  const tr = await staffTr();

  return (
    <>
      <h1>{tr('Exchange rates')}</h1>
      <p className="adm-muted">{tr('US dollars for one unit of each currency, as the bank gave it. Purchase orders take the rate on the day they are approved; stock is costed at the rate on the day it arrives. A day without a rate uses the latest one before it.')}</p>
      <Flash {...await searchParams} />

      <div className="adm-stats" style={{ marginBottom: 24 }}>
        {foreign.map((c) => { const r = latest.get(c.code); return (
          <div key={c.code} className="adm-stat-card">
            <span>{c.code} · {tr.msg(c.name)}</span>
            <b>{r ? Number(r.rateToUsd) : '—'}</b>
            <small>{r ? `${r.rateDate === today ? tr('today') : tr('from {date}', { date: fmtDay(r.rateDate, tr.lang) })}` : tr('No rate yet: purchases in this currency can’t be approved.')}</small>
          </div>
        ); })}
      </div>

      {can(s.actor, 'cost.edit') && foreign.length > 0 && (
        <form action={setRateAction} className="adm-filters adm-card" style={{ padding: 16 }}>
          <label>{tr('Currency')} <select name="currency">{foreign.map((c) => <option key={c.code}>{c.code}</option>)}</select></label>
          <label>{tr('Date')} <input name="rateDate" type="date" required max={today} defaultValue={today} /></label>
          <label>{tr('USD for 1 unit')} <input name="rate" inputMode="decimal" required placeholder="0.65" style={{ width: 130 }} /></label>
          {/* Needed only when the rate is more than 10 times up or down from the last one (QA loop 2026-12-03, B4-15) */}
          <label className="adm-check"><input type="checkbox" name="confirmed" /> {tr('The rate is right')}</label>
          <button className="adm-btn">{tr('Save rate')}</button>
        </form>
      )}

      <h2>{tr('History')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Date')}</th><th>{tr('Currency')}</th><th className="adm-num">{tr('USD for 1 unit')}</th><th>{tr('Entered')}</th></tr></thead>
          <tbody>
            {rates.map((r) => <tr key={r.id}><td>{fmtDay(r.rateDate, tr.lang)}</td><td>{r.currency}</td><td className="adm-num">{Number(r.rateToUsd)}</td><td>{fmtDate(r.createdAt, tr.lang)}</td></tr>)}
            {!rates.length && <EmptyRows cols={4}>{tr('No rates yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>

      {can(s.actor, 'settings.manage') && (
        <>
          <h2>{tr('Currencies')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Code')}</th><th>{tr('Name')}</th><th>{tr('Status')}</th><th /></tr></thead>
              <tbody>
                {curs.map((c) => (
                  <tr key={c.code}>
                    <td>{c.code}</td><td>{tr.msg(c.name)}</td>
                    <td><span className={`adm-pill ${c.enabled ? 'ok' : ''}`}>{c.enabled ? tr('enabled') : tr('off')}</span></td>
                    <td style={{ textAlign: 'right' }}>{c.code !== 'USD' && (
                      <form action={setCurrencyAction}><input type="hidden" name="code" value={c.code} /><input type="hidden" name="enabled" value={c.enabled ? '0' : '1'} /><button className="adm-btn ghost small">{c.enabled ? tr('Turn off') : tr('Turn on')}</button></form>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form action={setCurrencyAction} className="adm-filters" style={{ marginTop: 12 }}>
            <input type="hidden" name="enabled" value="1" />
            <label>{tr('Code')} <input name="code" required maxLength={3} placeholder="NZD" style={{ width: 90 }} /></label>
            <label className="grow">{tr('Name')} <input name="name" placeholder={tr('New Zealand dollar')} /></label>
            <button className="adm-btn ghost">{tr('Add currency')}</button>
          </form>
        </>
      )}
    </>
  );
}
