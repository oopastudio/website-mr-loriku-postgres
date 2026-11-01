import type { SectionProps } from './registry';
import { getCollection, collectionProducts } from '@/lib/catalog';
import { imageUrl, srcSet } from '@/lib/format';
import { CATALOGUE } from '@/components/collection/catalogue';

// sections/ml-subcategories.liquid: subcategory tiles from the catalogue tree. A top category shows
// its groups, a group its leaves; a leaf collection renders nothing. Tile photo: the linked
// collection's image, else its first product's photo. Desktop shows these in the listing sidebar.

const CSS = `.ml-subcats { padding-top: 40px !important; padding-bottom: 0 !important; }
  @media (max-width: 749px) { .ml-subcats { padding-top: 28px !important; } }
  /* Desktop lists these in the listing sidebar (snippets/ml-facet-cats.liquid) */
  @media (min-width: 750px) { .ml-subcats { display: none; } }
    .ml-subcats__heading { margin: 0 0 20px; }
    .ml-subcats__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 16px; margin: 0; padding: 0; }
    .ml-subcats__tile { display: block; color: #111; text-decoration: none; }
    .ml-subcats__img { display: block; aspect-ratio: 1; overflow: hidden; border-radius: var(--ml-radius, 12px); background: #f5f5f7; }
    .ml-subcats__img img { width: 100%; height: 100%; object-fit: contain; padding: 8%; mix-blend-mode: multiply; transition: transform .3s ease; }
    .ml-subcats__tile:hover img { transform: scale(1.04); }
    .ml-subcats__name { display: block; margin-top: 8px; font-size: 0.875rem; font-weight: 600; line-height: 1.3; }
    .ml-subcats__tile:hover .ml-subcats__name { text-decoration: underline; text-underline-offset: 3px; }
    @media (max-width: 749px) {
      .ml-subcats__grid { display: flex; overflow-x: auto; gap: 12px; scroll-snap-type: x mandatory; scroll-padding-inline: 0; scrollbar-width: none; }
      .ml-subcats__grid::-webkit-scrollbar { display: none; }
      .ml-subcats__grid > li { flex: 0 0 38%; scroll-snap-align: start; }
    }`;

function tileImage(url: string) {
  if (!url.includes('/collections/')) return null;
  const handle = url.split('/collections/').pop()!.split('?')[0];
  const c = getCollection(handle);
  if (!c) return null;
  if (c.image) return { src: c.image.src, width: c.image.width || 600, height: c.image.height || 600 };
  const img = collectionProducts(handle, 1)[0]?.images[0];
  return img ? { src: img.src, width: img.width, height: img.height } : null;
}

export default function MlSubcategories({ section, context }: SectionProps) {
  const here = context.collection ? `/collections/${context.collection.handle}` : context.path;
  const start = CATALOGUE.findIndex((n) => n.level !== 'M' && n.url === here);
  if (start < 0) return null;
  const found = CATALOGUE[start];
  const childLevel = found.level === '1' ? '2' : found.level === '2' ? '3' : '';
  if (!childLevel) return null;

  const tiles: { title: string; url: string }[] = [];
  for (const n of CATALOGUE.slice(start + 1)) {
    if (n.level === 'M' || n.level === '1') break;
    if (found.level === '2' && n.level === '2') break;
    if (n.level !== childLevel) continue;
    tiles.push({ title: n.title, url: n.url });
  }
  const heading = String(section.settings?.heading ?? '').replace('[category]', found.title);

  return (
    <>
      <div className="ml-sec ml-subcats">
        <div className="ml-wrap">
          {heading && <h2 className="ml-title ml-subcats__heading">{heading}</h2>}
          <ul className="ml-subcats__grid list-unstyled" role="list">
            {tiles.map((t) => {
              const img = tileImage(t.url);
              const w = img ? Math.min(600, img.width) : 0;
              return (
                <li key={t.url + t.title}>
                  <a className="ml-subcats__tile" href={t.url}>
                    <span className="ml-subcats__img">
                      {img && (
                        <img
                          src={imageUrl(img.src, 600)}
                          alt=""
                          srcSet={srcSet(img.src, [300, 450, 600])}
                          width={w}
                          height={Math.round((w * img.height) / img.width)}
                          loading="lazy"
                          sizes="(min-width: 990px) 16vw, 45vw"
                        />
                      )}
                    </span>
                    <span className="ml-subcats__name">{t.title}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
    </>
  );
}
