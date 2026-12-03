'use client';

import { useEffect, useRef, useState } from 'react';
import type { SizeGuide } from '@/lib/size-guide';

// Size guide (Han, 2 Dec 2026): a "Size guide" link under the sizes, like Uniqlo's, that opens a side
// panel with the brand's own size chart(s) for this kind of item, how to measure, and WhatsApp help.

const MEASURE: Record<SizeGuide['kind'], [string, string][]> = {
  tops: [
    ['Chest', 'Around the fullest part of your chest, under the arms, keeping the tape level.'],
    ['Waist', 'Around your natural waist, the narrowest part of your body.'],
    ['Hips', 'Around the fullest part of your hips, feet together.'],
  ],
  bottoms: [
    ['Waist', 'Around your natural waist, where you wear your pants, keeping a finger under the tape.'],
    ['Hips', 'Around the fullest part of your hips, feet together.'],
    ['Inside leg', 'From the top of your inner thigh to the floor, without shoes.'],
  ],
  coveralls: [
    ['Chest', 'Around the fullest part of your chest, under the arms.'],
    ['Waist', 'Around your natural waist.'],
    ['Height', 'Standing straight against a wall, without shoes.'],
  ],
  belts: [
    ['Waist', 'Around your waist where you wear the belt, over your pants, or measure a belt that fits you from the buckle to the hole you use.'],
  ],
  footwear: [
    ['Foot length', 'Stand on a sheet of paper with your heel against a wall. Mark the tip of your longest toe and measure from the wall to the mark. Measure both feet and use the longer one.'],
  ],
};

const RulerIcon = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="8" width="20" height="8" rx="1.5" />
    <path d="M6 8v3M10 8v4M14 8v3M18 8v4" strokeLinecap="round" />
  </svg>
);
const CloseIcon = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export function SizeGuideLink({ guide, waHref }: { guide: SizeGuide; waHref: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.classList.remove('theme-drawer__dialog--closing');
      d.classList.add('theme-drawer__dialog--opening');
      d.showModal();
      document.documentElement.style.overflow = 'hidden';
      const t = setTimeout(() => d.classList.remove('theme-drawer__dialog--opening'), 600);
      return () => clearTimeout(t);
    }
    if (!open && d.open) {
      d.classList.remove('theme-drawer__dialog--opening');
      d.classList.add('theme-drawer__dialog--closing');
      document.documentElement.style.overflow = '';
      const t = setTimeout(() => {
        d.classList.remove('theme-drawer__dialog--closing');
        d.close();
      }, getComputedStyle(d).animationName !== 'none' ? 350 : 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  const chart = guide.charts[Math.min(tab, guide.charts.length - 1)];
  const unit = chart.unit && !chart.title.includes(chart.unit) ? ` (${chart.unit})` : '';
  const measureNote =
    chart.measure === 'garment' ? 'These are garment measurements, taken flat across the item.' : chart.measure === 'foot' || chart.measure === 'conversion' ? '' : 'These are body measurements. Pick the size that matches your own measurements.';

  return (
    <>
      <button type="button" className="ml-sizeguide__link" onClick={() => setOpen(true)} aria-haspopup="dialog">
        {RulerIcon}
        <span>Size guide</span>
      </button>
      <theme-drawer id="size-guide-drawer" open={open ? '' : undefined}>
        <dialog
          ref={ref}
          className="theme-drawer__dialog color-custom-drawer ml-sizeguide"
          aria-labelledby="size-guide-heading"
          onCancel={(e) => {
            e.preventDefault();
            setOpen(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="ml-sizeguide__inner">
            <div className="theme-drawer__header">
              <h2 className="theme-drawer__title h4" id="size-guide-heading">
                Size guide
              </h2>
              <button className="theme-drawer__close-button" onClick={() => setOpen(false)} type="button" aria-label="Close">
                <span className="svg-wrapper">{CloseIcon}</span>
              </button>
            </div>
            <div className="ml-sizeguide__body">
              <p className="ml-sizeguide__brand">{guide.brand} sizes</p>
              {guide.charts.length > 1 && (
                <div className="ml-sizeguide__tabs" role="tablist" aria-label="Size charts">
                  {guide.charts.map((c, i) => (
                    <button key={c.id} type="button" role="tab" aria-selected={i === tab} className="ml-sizeguide__tab" onClick={() => setTab(i)}>
                      {c.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="ml-sizeguide__tablewrap" role="tabpanel" tabIndex={0} aria-label={`${chart.title}${unit}`}>
                <table className="ml-sizeguide__table">
                  <caption>
                    {chart.title}
                    {unit}
                  </caption>
                  <thead>
                    <tr>
                      {chart.columns.map((c) => (
                        <th key={c} scope="col">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {chart.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((cell, j) =>
                          j === 0 ? (
                            <th key={j} scope="row">
                              {cell}
                            </th>
                          ) : (
                            <td key={j}>{cell}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {measureNote && <p className="ml-sizeguide__note">{measureNote}</p>}

              <h3 className="ml-sizeguide__h">How to measure</h3>
              <dl className="ml-sizeguide__measure">
                {MEASURE[guide.kind].map(([t, d]) => (
                  <div key={t}>
                    <dt>{t}</dt>
                    <dd>{d}</dd>
                  </div>
                ))}
              </dl>

              <p className="ml-sizeguide__help">
                Between sizes or not sure? <a href={waHref} target="_blank" rel="noopener">Ask us on WhatsApp</a> and we&rsquo;ll help you choose.
              </p>
              {chart.source && <p className="ml-sizeguide__source">From {guide.brand}&rsquo;s published size chart.</p>}
            </div>
          </div>
        </dialog>
      </theme-drawer>
    </>
  );
}
