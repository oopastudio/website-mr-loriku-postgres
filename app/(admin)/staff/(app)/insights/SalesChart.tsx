// Net sales per day or week as a single-series bar chart, drawn on the server as SVG. One series, so no
// legend: the heading names it. Each bar carries a native tooltip (date and amount) over a hit area the
// full height of the plot, and the same figures are in the table under the chart.

import type { Tr } from '@/lib/i18n/tr-core';
import { fmtDay } from '../data';

type Point = { bucket: string; net: number };

const W = 720, H = 220, LEFT = 64, BOTTOM = 26, TOP = 8;
const money = (c: number) => `$${Math.round(c / 100).toLocaleString('en-US')}`;
// $1M and up reads "$2M", not "$2000k", so the label fits left of the plot (layout audit 9 Dec)
const short = (c: number) => (c >= 1_000_000_00 ? `$${+(c / 1_000_000_00).toFixed(1)}M` : c >= 100_000_00 ? `$${Math.round(c / 100_000)}k` : c >= 10_000_00 ? `$${(c / 100_000).toFixed(1)}k` : money(c));
// "3 Nov" (Tetun month names in Tetun); a week bucket reads "3 Nov week"
const label = (d: string, unit: string, tr: Tr) => {
  const day = tr.lang === 'tet' ? fmtDay(d, tr.lang).replace(/ \d{4}$/, '') : new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  return unit === 'week' ? tr('{date} week', { date: day }) : day;
};

/** A round axis maximum (1, 2 or 5 × 10ⁿ) at or above the largest value. */
function niceMax(v: number) {
  if (v <= 0) return 100_00;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * p).find((x) => x >= v)!;
}

export function SalesChart({ points, unit, tr }: { points: Point[]; unit: string; tr: Tr }) {
  const max = niceMax(Math.max(...points.map((p) => p.net), 0));
  const plotW = W - LEFT, plotH = H - BOTTOM - TOP;
  const slot = plotW / Math.max(points.length, 1);
  const barW = Math.max(2, Math.min(28, slot - 2)); // at least a 2px gap between bars
  const y = (v: number) => TOP + plotH - (Math.max(0, v) / max) * plotH;
  const every = Math.ceil(points.length / 8); // at most about eight date labels

  return (
    <figure className="adm-chart">
      <div className="adm-chart-scroll">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={unit === 'week' ? tr('Net sales per week') : tr('Net sales per day')}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={LEFT} x2={W} y1={y(max * f)} y2={y(max * f)} className="adm-chart-grid" />
              <text x={LEFT - 8} y={y(max * f) + 4} textAnchor="end" className="adm-chart-axis">{short(max * f)}</text>
            </g>
          ))}
          {points.map((p, i) => {
            const x = LEFT + i * slot + (slot - barW) / 2;
            const top = y(p.net);
            const h = TOP + plotH - top;
            const r = Math.min(4, barW / 2, h);
            return (
              <g key={p.bucket} className="adm-chart-bar">
                <title>{`${label(p.bucket, unit, tr)}: ${money(p.net)}`}</title>
                <rect x={LEFT + i * slot} y={TOP} width={slot} height={plotH} fill="transparent" />
                {h > 0 && <path d={`M${x},${TOP + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${TOP + plotH} Z`} />}
                {i % every === 0 && <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="adm-chart-axis">{label(p.bucket, 'day', tr)}</text>}
              </g>
            );
          })}
          <line x1={LEFT} x2={W} y1={TOP + plotH} y2={TOP + plotH} className="adm-chart-base" />
        </svg>
      </div>
      <details>
        <summary>{tr('Show as a table')}</summary>
        <table className="adm-table">
          <thead><tr><th>{unit === 'week' ? tr('Week starting') : tr('Day')}</th><th className="adm-num">{tr('Net sales')}</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.bucket}><td>{label(p.bucket, 'day', tr)}</td><td className="adm-num">{money(p.net)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
