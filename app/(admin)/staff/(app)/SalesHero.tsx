// Dashboard hero for the Owner and Manager: today's takings, against the same day last week up to this
// hour, and the last 14 days as one series of bars (today in the accent, the rest a tint of it). Each bar
// has a native tooltip; the figures are also linked from the daily report.

import type { Tr } from '@/lib/i18n/tr';

type Day = { day: string; total: number; n: number };

const money = (c: number) => `$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const whole = (c: number) => `$${Math.round(c / 100).toLocaleString('en-AU')}`;
const weekday = (d: string, style: 'short' | 'long' = 'short') => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: style });
const dayMonth = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

const W = 300, H = 120, GAP = 6, BASE = 100;

export function SalesHero({ days, weekAgo, tr }: { days: Day[]; weekAgo: number; tr: Tr }) {
  // The bar labels are the weekday's first two letters
  const barDay = (d: string) => weekday(d).slice(0, 2);
  const today = days[days.length - 1];
  const max = Math.max(...days.map((d) => d.total), 1);
  const slot = W / days.length;
  const bw = slot - GAP;
  const change = weekAgo ? (today.total - weekAgo) / weekAgo : null;
  const fortnight = days.reduce((a, d) => a + d.total, 0);

  return (
    <a href="/staff/reports/day" className="adm-hero">
      <div className="adm-hero-figures">
        <span>{tr('Sales today')}</span>
        <b>{money(today.total)}</b>
        <small>
          {change === null ? tr('No sales last {day} to compare', { day: weekday(today.day, 'long') }) : <><em className={change < 0 ? 'down' : 'up'}>{change >= 0 ? '+' : '−'}{Math.abs(change * 100).toFixed(0)}%</em> {tr('on last {day} at this time', { day: weekday(today.day, 'long') })}</>}
        </small>
        <dl>
          <div><dt>{tr('Sales')}</dt><dd>{today.n}</dd></div>
          <div><dt>{tr('Average')}</dt><dd>{today.n ? money(Math.round(today.total / today.n)) : '—'}</dd></div>
          <div><dt>{tr('14 days')}</dt><dd>{whole(fortnight)}</dd></div>
        </dl>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="adm-hero-chart" role="img" aria-label={tr('Sales for each of the last 14 days')}>
        <line x1="0" x2={W} y1={BASE} y2={BASE} className="adm-hero-base" />
        {days.map((d, i) => {
          const h = d.total ? Math.max(4, (d.total / max) * (BASE - 8)) : 0;
          const x = i * slot + GAP / 2;
          const r = Math.min(4, bw / 2, h);
          const last = i === days.length - 1;
          return (
            <g key={d.day} className={last ? 'today' : undefined}>
              <title>{d.n === 1 ? tr('{day}: {amount} from {n} sale', { day: dayMonth(d.day), amount: money(d.total), n: d.n }) : tr('{day}: {amount} from {n} sales', { day: dayMonth(d.day), amount: money(d.total), n: d.n })}</title>
              <rect x={i * slot} y="0" width={slot} height={H} fill="transparent" />
              {h === 0 && <rect x={x} y={BASE - 2} width={bw} height="2" rx="1" className="adm-hero-empty" />}
              {h > 0 && <path d={`M${x},${BASE} V${BASE - h + r} Q${x},${BASE - h} ${x + r},${BASE - h} H${x + bw - r} Q${x + bw},${BASE - h} ${x + bw},${BASE - h + r} V${BASE} Z`} />}
              {(i % 2 === 1 || last) && <text x={x + bw / 2} y={H - 2} textAnchor="middle">{last ? tr('Today') : barDay(d.day)}</text>}
            </g>
          );
        })}
      </svg>
    </a>
  );
}
