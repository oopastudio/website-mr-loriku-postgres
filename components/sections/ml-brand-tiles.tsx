import { allProducts } from '@/lib/catalog';
import { handleize } from '@/lib/format';
import type { SectionProps } from './registry';
import { featuredImage, isAvailable, publicFileExists } from './ml-home-shared';
import { Scroller } from './ml-scroller.client';

// Myer-style "Brands we love": a sideways row of tiles, one per brand we stock most of, with the brand's
// logo on a warm background (or its name when there's no logo file), the brand name and how many products
// are in stock. Each links to all products filtered by that brand. Settings: heading, count.

// Vendor names in the catalogue whose logo file name isn't simply handleize(vendor).
const LOGO_ALIASES: Record<string, string> = {
  'biz-corporate': 'biz-corporates',
  kinggee: 'king-gee',
  '511': '5-11',
};

function logoFor(vendor: string): string | null {
  const key = handleize(vendor);
  for (const k of [LOGO_ALIASES[key], key].filter(Boolean)) {
    if (publicFileExists(`/shop-images/brand-${k}.png`)) return `/shop-images/brand-${k}.png`;
  }
  return null;
}

export default function MlBrandTiles({ section }: SectionProps) {
  const s = section.settings ?? {};
  const counts = new Map<string, number>();
  for (const p of allProducts()) {
    if (p.vendor && p.vendor !== 'Mr. Loriku' && isAvailable(p) && featuredImage(p)) counts.set(p.vendor, (counts.get(p.vendor) ?? 0) + 1);
  }
  const brands = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, s.count || 12)
    .map(([name, n]) => ({ name, n, logo: logoFor(name) }));
  if (!brands.length) return null;
  const heading = s.heading || 'Brands we love';

  return (
    <div className="ml-sec ml-brandtiles">
      <div className="ml-wrap">
        <h2 className="ml-title ml-myer-heading">{heading}</h2>
        <Scroller label={heading}>
          {brands.map((b) => (
            <li key={b.name} className="ml-brandtiles__item">
              <a className="ml-brandtiles__tile" href={`/collections/all?${new URLSearchParams({ 'filter.p.vendor': b.name })}`}>
                <span className="ml-brandtiles__media">
                  {b.logo ? <img src={b.logo} alt="" loading="lazy" /> : <span className="ml-brandtiles__wordmark">{b.name}</span>}
                </span>
                <span className="ml-brandtiles__name">{b.name}</span>
                <span className="ml-brandtiles__count">{b.n} products in stock</span>
              </a>
            </li>
          ))}
        </Scroller>
      </div>
    </div>
  );
}
