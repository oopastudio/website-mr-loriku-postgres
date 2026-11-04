import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { addDays, diliDay } from '@/modules/platform/fx';
import { byChannel, categoryCover, change, salesSeries, slowMovers, topProducts, totals } from '@/modules/reporting/insights';
import { NotAllowed } from '../NotAllowed';
import { fmtDay, listLocations } from '../data';
import { canInsights } from '../access';
import { SalesChart } from './SalesChart';
import type { Tr } from '@/lib/i18n/tr-core';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Insights') };
}

const PERIODS = { '30': 'Last 30 days', '90': 'Last 90 days', '365': 'Last 12 months' } as const;
const CHANNELS: Record<string, string> = { till: 'Shop till', portal: 'Website and portal', staff: 'Staff orders', exchange: 'Exchanges' };
const money = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const pct = (f: number | null, digits = 0) => (f === null ? '—' : `${(f * 100).toFixed(digits)}%`);

function Delta({ now, before, points, tr }: { now: number; before: number; points?: boolean; tr: Tr }) {
  // Margin compares in percentage points; everything else as a percentage change
  const d = points ? now - before : change(now, before);
  if (d === null) return <small>{tr('No earlier figures to compare')}</small>;
  const text = points ? tr('{n} pts', { n: `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}` }) : `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(0)}%`;
  return <small><span className={d < 0 ? 'adm-neg' : 'adm-pos'}>{text}</span> {tr('on the previous period')}</small>;
}

export default async function InsightsPage({ searchParams }: { searchParams: Promise<{ period?: string; location?: string }> }) {
  const s = await requireStaff();
  if (!canInsights(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const period = (Object.keys(PERIODS) as (keyof typeof PERIODS)[]).find((p) => p === sp.period) ?? '90';
  const days = Number(period);
  const to = addDays(diliDay(), -1); // complete days only
  const from = addDays(to, -(days - 1));
  const locationId = Number(sp.location) || null;
  const r = { from, to, locationId };
  const prev = { from: addDays(from, -days), to: addDays(from, -1), locationId };

  const [data, locations] = await Promise.all([
    withOrg(async (tx) => ({
      now: await totals(tx, r),
      before: await totals(tx, prev),
      series: await salesSeries(tx, r),
      channels: await byChannel(tx, r),
      top: await topProducts(tx, r),
      slow: await slowMovers(tx, { ...r, days: Math.min(days, 90) }),
      cover: await categoryCover(tx, r),
    }), s.actor.organisationId),
    listLocations(s.actor.organisationId),
  ]);
  const { now, before } = data;
  const channelTotal = data.channels.reduce((a, c) => a + c.net, 0);
  const tiles = [
    { label: tr('Net sales'), value: money(now.net), delta: <Delta now={now.net} before={before.net} tr={tr} /> },
    { label: tr('Gross profit'), value: money(now.profit), delta: <Delta now={now.profit} before={before.profit} tr={tr} />, note: now.uncovered ? tr('{amount} of sales has no cost recorded', { amount: money(now.uncovered) }) : undefined },
    { label: tr('Margin'), value: pct(now.margin, 1), delta: now.margin !== null && before.margin !== null ? <Delta now={now.margin} before={before.margin} points tr={tr} /> : <small>{tr('On sales with a recorded cost')}</small> },
    { label: tr('Orders'), value: now.orders.toLocaleString('en-US'), delta: <Delta now={now.orders} before={before.orders} tr={tr} /> },
    { label: tr('Average order'), value: money(now.aov), delta: <Delta now={now.aov} before={before.aov} tr={tr} /> },
    { label: tr('Units sold'), value: now.units.toLocaleString('en-US'), delta: <Delta now={now.units} before={before.units} tr={tr} /> },
  ];

  return (
    <>
      <h1>{tr('Insights')}</h1>
      <p className="adm-muted">{tr('{from} to {to}, compared with the {n} days before. Complete days only; today joins tomorrow.', { from: fmtDay(from, tr.lang), to: fmtDay(to, tr.lang), n: days })}</p>
      <form className="adm-filters">
        <select name="period" defaultValue={period} aria-label={tr('Period')}>{Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>
        <select name="location" defaultValue={locationId ?? ''} aria-label={tr('Location')}>
          <option value="">{tr('All locations')}</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code} {l.name}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Show')}</button>
      </form>

      <div className="adm-stats">
        {tiles.map((t) => (
          <div key={t.label} className="adm-stat-card"><span>{t.label}</span><b>{t.value}</b>{t.delta}{t.note && <small>{t.note}</small>}</div>
        ))}
      </div>

      <section className="adm-section">
        <h2 className="adm-section-label">{data.series.unit === 'week' ? tr('Net sales per week') : tr('Net sales per day')}</h2>
        <div className="adm-card"><SalesChart points={data.series.points} unit={data.series.unit} tr={tr} /></div>
      </section>

      <div className="adm-two">
        <section className="adm-section">
          <h2 className="adm-section-label">{tr('Best sellers')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Product')}</th><th className="adm-num">{tr('Units')}</th><th className="adm-num">{tr('Net sales')}</th><th className="adm-num">{tr('Margin')}</th><th className="adm-num">{tr('On hand')}</th></tr></thead>
              <tbody>
                {data.top.map((p) => <tr key={p.product_id}><td>{p.title}</td><td className="adm-num">{p.units}</td><td className="adm-num">{money(p.net)}</td><td className="adm-num">{pct(p.margin)}</td><td className="adm-num">{p.on_hand}</td></tr>)}
                {!data.top.length && <tr><td colSpan={5} className="adm-muted">{tr('No sales in this period.')}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <section className="adm-section">
          <h2 className="adm-section-label">{tr('Sales by channel')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Channel')}</th><th className="adm-num">{tr('Orders')}</th><th className="adm-num">{tr('Net sales')}</th><th>{tr('Share')}</th></tr></thead>
              <tbody>
                {data.channels.map((c) => {
                  const share = channelTotal ? c.net / channelTotal : 0;
                  return (
                    <tr key={c.channel}>
                      <td>{CHANNELS[c.channel] ? tr.msg(CHANNELS[c.channel]) : c.channel}</td><td className="adm-num">{c.orders}</td><td className="adm-num">{money(c.net)}</td>
                      <td style={{ minWidth: 120 }}><div className="adm-progress" aria-hidden><span style={{ width: `${share * 100}%` }} /></div><div className="adm-sub">{pct(share)}</div></td>
                    </tr>
                  );
                })}
                {!data.channels.length && <tr><td colSpan={4} className="adm-muted">{tr('No sales in this period.')}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="adm-section">
        <h2 className="adm-section-label">{tr('Sell-through and days of cover')}</h2>
        <p className="adm-muted" style={{ marginTop: -8 }}>{tr('Sell-through is units sold in the period against those sold plus those still on hand. Days of cover is how long the stock on hand lasts at this period’s rate of sale.')}</p>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Category')}</th><th className="adm-num">{tr('Sold')}</th><th className="adm-num">{tr('On hand')}</th><th className="adm-num">{tr('Stock value')}</th><th className="adm-num">{tr('Sell-through')}</th><th className="adm-num">{tr('Days of cover')}</th></tr></thead>
            <tbody>
              {data.cover.map((c) => (
                <tr key={c.category}>
                  <td>{c.category}</td><td className="adm-num">{c.sold}</td><td className="adm-num">{c.on_hand}</td><td className="adm-num">{money(c.value)}</td>
                  <td className="adm-num">{pct(c.sellThrough)}</td>
                  <td className="adm-num">{c.cover === null ? (c.on_hand > 0 ? <span className="adm-muted">{tr('Not selling')}</span> : '—') : c.cover > 365 ? tr('Over a year') : c.cover}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="adm-section">
        <h2 className="adm-section-label">{tr('Slow movers')}</h2>
        <p className="adm-muted" style={{ marginTop: -8 }}>{tr('In stock with no sale in the last {n} days, the most money tied up first.', { n: Math.min(days, 90) })}</p>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('On hand')}</th><th className="adm-num">{tr('Value at cost')}</th><th>{tr('Last sold')}</th></tr></thead>
            <tbody>
              {data.slow.map((x, i) => (
                <tr key={i}><td>{x.title}<div className="adm-sub">{x.variant}{x.sku ? ` · ${x.sku}` : ''}</div></td><td className="adm-num">{x.on_hand}</td><td className="adm-num">{money(x.value)}</td><td>{x.last_sold ? fmtDay(x.last_sold, tr.lang) : <span className="adm-muted">{tr('Never')}</span>}</td></tr>
              ))}
              {!data.slow.length && <tr><td colSpan={4} className="adm-muted">{tr('Everything in stock has sold recently.')}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
