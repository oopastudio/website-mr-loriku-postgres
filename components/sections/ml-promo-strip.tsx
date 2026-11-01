import { blocksOf } from '@/lib/theme';
import { resolveLink } from '@/lib/format';
import type { SectionProps } from './registry';

// Row of black promo boxes under the header (Myer style). Blocks: item { text, link }.
export default function MlPromoStrip({ section }: SectionProps) {
  const items = blocksOf(section).filter((b) => b.settings?.text);
  if (!items.length) return null;
  return (
    <div className="ml-promo-strip">
      <ul className="ml-promo-strip__list ml-wrap list-unstyled" role="list">
        {items.map((b) => {
          const href = resolveLink(b.settings!.link);
          return (
            <li key={b.id}>
              {href ? <a href={href}>{b.settings!.text}</a> : <span>{b.settings!.text}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
