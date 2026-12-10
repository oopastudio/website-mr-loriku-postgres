// The figures strip above Shopify-style lists, with its period picker (Today / Last 7 days / Last 30 days).
import { withParams } from './Pager';
import { PERIODS, type Period } from './periods';

type Tr = ((s: string, v?: Record<string, string | number>) => string);
export type StripItem = { label: string; value: string; change: number | null; hint?: string };

export function PeriodStrip({ tr, period, path, keep, items, short }: {
  tr: Tr; period: Period; path: string; keep: Record<string, string | undefined>; items: StripItem[];
  /** Shopify shortens the button for the 30-day default on Products: "30 days" */ short?: boolean;
}) {
  const label = short && period.key === '30d' ? tr('30 days') : tr(period.label);
  return (
    <section className="adm-strip" aria-label={tr(period.label)}>
      <details className="adm-period">
        <summary className="adm-strip-when">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
          {label}
        </summary>
        <div className="adm-period-menu" role="menu">
          {PERIODS.map((x) => (
            <a key={x.key} role="menuitemradio" aria-checked={x.key === period.key} className={x.key === period.key ? 'on' : undefined}
              href={withParams(path, { ...keep, period: x.key })}>
              <b>{tr(x.label)}</b><span>{tr(x.compare)}</span>
            </a>
          ))}
        </div>
      </details>
      {items.map((x) => (
        <div key={x.label} title={x.hint}>
          <span>{x.label}</span>
          <b>{x.value}</b>
          {x.change != null && x.change !== 0 && <small className={x.change > 0 ? 'up' : 'down'} title={tr(period.compare)}>{x.change > 0 ? '↗' : '↘'} {Math.abs(x.change)}%</small>}
        </div>
      ))}
    </section>
  );
}
