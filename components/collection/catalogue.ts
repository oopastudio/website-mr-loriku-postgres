// The catalogue tree (level | title | code | link | image per line), shared with the menu in
// components/layout/catalogue.ts, its single source. Used by the breadcrumbs, the subcategory tiles and the
// listing sidebar.
import { CATALOGUE_TEXT } from '@/components/layout/catalogue';

export { CATALOGUE_TEXT };

export type CatalogueNode = { level: '1' | '2' | '3' | 'M'; title: string; code: string; url: string; image: string };

export const CATALOGUE: CatalogueNode[] = CATALOGUE_TEXT.trim()
  .split('\n')
  .map((line) => {
    const f = line.trim().split('|');
    return { level: f[0] as CatalogueNode['level'], title: f[1] ?? '', code: f[2] ?? '', url: f[3] ?? '', image: f[4] ?? '' };
  });

/** Index of the first non-merchandising node linking to `url`, or -1. */
export function findNode(url: string): number {
  return CATALOGUE.findIndex((n) => n.level !== 'M' && n.url === url);
}
