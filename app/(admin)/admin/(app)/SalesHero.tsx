// Dashboard hero for the Owner and Manager: today's takings, against the same day last week up to this
// hour, and the last 14 days as one series of bars (today in the accent, the rest a tint of it). Each bar
// has a native tooltip; the figures are also linked from the daily report.

type Day = { day: string; total: number; n: number };

const money = (c: number) => `$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const whole = (c: number) => `$${Math.round(c / 100).toLocaleString('en-AU')}`;
const weekday = (d: string, style: 'short' | 'long' = 'short') => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: style });
const dayMonth = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

const W = 300, H = 120, GAP = 6, BASE = 100;

export function SalesHero({ days, weekAgo }: { days: Day[]; weekAgo: number }) {
  const today = days[days.length - 1];
  const max = Math.max(...days.map((d) => d.total), 1);
  const slot = W / days.length;
  const bw = slot - GAP;
  const change = weekAgo ? (today.total - weekAgo) / weekAgo : null;
  const fortnight = days.reduce((a, d) => a + d.total, 0);

  return (
    <a href="/admin/reports/day" className="adm-hero">
      <div className="adm-hero-figures">
        <span>Sales today</span>
        <b>{money(today.total)}</b>
        <small>
          {change === null ? `No sales last ${weekday(today.day, 'long')} to compare` : <><em className={change < 0 ? 'down' : 'up'}>{change >= 0 ? '+' : '−'}{Math.abs(change * 100).toFixed(0)}%</em> on last {weekday(today.day, 'long')} at this time</>}
        </small>
        <dl>
          <div><dt>Sales</dt><dd>{today.n}</dd></div>
          <div><dt>Average</dt><dd>{today.n ? money(Math.round(today.total / today.n)) : '—'}</dd></div>
          <div><dt>14 days</dt><dd>{whole(fortnight)}</dd></div>
        </dl>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="adm-hero-chart" role="img" aria-label="Sales for each of the last 14 days">
        <line x1="0" x2={W} y1={BASE} y2={BASE} className="adm-hero-base" />
        {days.map((d, i) => {
          const h = d.total ? Math.max(4, (d.total / max) * (BASE - 8)) : 0;
          const x = i * slot + GAP / 2;
          const r = Math.min(4, bw / 2, h);
          const last = i === days.length - 1;
          return (
            <g key={d.day} className={last ? 'today' : undefined}>
              <title>{`${dayMonth(d.day)}: ${money(d.total)} from ${d.n} sale${d.n === 1 ? '' : 's'}`}</title>
              <rect x={i * slot} y="0" width={slot} height={H} fill="transparent" />
              {h === 0 && <rect x={x} y={BASE - 2} width={bw} height="2" rx="1" className="adm-hero-empty" />}
              {h > 0 && <path d={`M${x},${BASE} V${BASE - h + r} Q${x},${BASE - h} ${x + r},${BASE - h} H${x + bw - r} Q${x + bw},${BASE - h} ${x + bw},${BASE - h + r} V${BASE} Z`} />}
              {(i % 2 === 1 || last) && <text x={x + bw / 2} y={H - 2} textAnchor="middle">{last ? 'Today' : weekday(d.day).slice(0, 2)}</text>}
            </g>
          );
        })}
      </svg>
    </a>
  );
}
