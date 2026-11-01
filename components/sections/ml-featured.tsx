import { getProduct } from '@/lib/catalog';
import { resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import { DealItem } from './ml-deals';
import { productCompareAt, productPrice, savingPct } from './ml-home-shared';

// Port of sections/ml-featured.liquid: hand-picked products in the Deals layout (snippets/ml-deal-styles).
// Products missing from the catalogue are skipped, as the Liquid skips blank product settings.
export default function MlFeatured({ section }: SectionProps) {
  const s = section.settings ?? {};
  const blocks = blocksOf(section);
  if (blocks.length === 0) return null;
  const hid = `ml-feat-h-${section.id}`;

  return (
    <section className="ml-deals" aria-labelledby={hid}>
      <div className="ml-deals__wrap">
        <div className="ml-deals__head">
          <div>
            <h2 className="ml-deals__heading" id={hid}>
              {s.heading}
            </h2>
            {s.text ? <p className="ml-deals__text">{s.text}</p> : null}
          </div>
          {s.link ? (
            <a className="ml-deals__all" href={resolveLink(s.link)}>
              {s.link_label}
            </a>
          ) : null}
        </div>

        <ul className="ml-deals__grid list-unstyled" role="list">
          {blocks.map((block) => {
            const p = block.settings?.product ? getProduct(block.settings.product) : undefined;
            if (!p) return null;
            const price = productPrice(p);
            const compare = productCompareAt(p);
            return <DealItem key={block.id} product={p} pct={compare > price ? savingPct(price, compare) : null} />;
          })}
        </ul>
      </div>
    </section>
  );
}
