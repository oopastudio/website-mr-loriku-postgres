import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import { Scroller } from './ml-scroller.client';

// Myer-style "Shop by price": solid colour tiles with large text, each linking to all products filtered
// by price. Settings: heading, color. Blocks: tile { label, min, max } (max empty = no upper limit).
export default function MlPriceTiles({ section }: SectionProps) {
  const s = section.settings ?? {};
  const tiles = blocksOf(section).filter((b) => b.settings?.label);
  if (!tiles.length) return null;
  const heading = s.heading || 'Shop by price';

  return (
    <div className="ml-sec ml-prices" style={{ '--ml-tile': s.color || '#e8501f' } as React.CSSProperties}>
      <div className="ml-wrap">
        <h2 className="ml-title ml-myer-heading">{heading}</h2>
        <Scroller label={heading}>
          {tiles.map((b) => {
            const { label, min, max } = b.settings!;
            const q = new URLSearchParams();
            if (min) q.set('filter.v.price.gte', String(min));
            if (max) q.set('filter.v.price.lte', String(max));
            return (
              <li key={b.id} className="ml-prices__item">
                <a className="ml-prices__tile" href={`/collections/all${q.size ? `?${q}` : ''}`}>
                  {label}
                </a>
              </li>
            );
          })}
        </Scroller>
      </div>
    </div>
  );
}
