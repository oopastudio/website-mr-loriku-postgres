import type { CSSProperties, ReactNode } from 'react';
import { cx } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';

// Port of sections/ml-stats.liquid ("Stats bar"). The Liquid prints the numbers as text (no count-up script).

const ICONS: Record<string, ReactNode> = {
  people: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
      <circle cx="17" cy="9" r="2.4" />
      <path d="M16.5 14.6c2.3.2 4 1.7 4.5 4.4" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.3" />
    </>
  ),
  box: (
    <>
      <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
      <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
    </>
  ),
};
const TICK = <path d="m4 12.5 5 5L20 6.5" />;

export default function MlStats({ section }: SectionProps) {
  const s = section.settings ?? {};
  const bg = String(s.background ?? '').toLowerCase();
  const blocks = blocksOf(section);
  const style = {
    '--ml-stats-n': blocks.length,
    '--ml-accent': s.accent,
    '--ml-bg': s.background,
    '--ml-fg': s.text_color,
  } as CSSProperties;

  return (
    <div className={cx('ml-stats ml-sec', (bg === '#ffffff' || bg === '#fff') && 'ml-stats--plain')} style={style}>
      <div className="ml-wrap">
        <div className="ml-stats__inner">
          {s.heading ? <h2 className="ml-title ml-stats__heading">{s.heading}</h2> : null}
          <div className="ml-stats__grid">
            {blocks.map((b) => {
              const icon = b.settings?.icon;
              return (
                <div className="ml-stats__item" key={b.id}>
                  {icon && icon !== 'none' ? (
                    <span className="ml-stats__icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        {ICONS[icon] ?? TICK}
                      </svg>
                    </span>
                  ) : null}
                  <div className="ml-stats__num">{b.settings?.number}</div>
                  <div className="ml-stats__label">{b.settings?.label}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
