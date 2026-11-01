import type { SectionProps } from './registry';
import { getMenu } from '@/lib/catalog';
import type { MenuItem } from '@/lib/types';
import { CATALOGUE } from '@/components/collection/catalogue';
import { BackToTop } from '@/components/collection/BackToTop.client';

// sections/ml-breadcrumbs.liquid: Home / category / group / collection, from the catalogue tree
// (snippets/ml-catalogue.liquid) when "use_catalogue" is on, else from the site and detailed menus.
// Also outputs BreadcrumbList structured data and the back-to-top button.

const SHOP_URL = 'https://mrloriku.com';
const ALL = '/collections/all';

type Crumb = { title: string; url: string };

function menuTrail(here: string, menuHandle: string, treeHandle: string) {
  const site = getMenu(menuHandle)?.items ?? [];
  const tree = getMenu(treeHandle)?.items ?? [];

  // "Products" crumb: the site menu's catalog link, or /collections/all
  let products: Crumb = { title: 'Products', url: ALL };
  const catalog = site.find((l) => l.url === ALL);
  if (catalog) products = { title: catalog.title, url: catalog.url };

  // Categories = every collection link in the site menu (2 levels)
  const categories: Crumb[] = [];
  for (const l1 of site) {
    if (l1.url.includes('/collections/') && l1.url !== ALL) categories.push({ title: l1.title, url: l1.url });
    for (const l2 of l1.items) if (l2.url.includes('/collections/') && l2.url !== ALL) categories.push({ title: l2.title, url: l2.url });
  }

  // Ancestors of this collection in the detailed menu (up to 2 levels above it)
  let a1: MenuItem | null = null;
  let a2: MenuItem | null = null;
  outer: for (const l1 of tree) {
    if (l1.url === here) break;
    for (const l2 of l1.items) {
      if (l2.url === here) {
        a1 = l1;
        break outer;
      }
      for (const l3 of l2.items) {
        if (l3.url === here) {
          a1 = l1;
          a2 = l2;
          break outer;
        }
      }
    }
  }

  let mid: Crumb[] = [];
  for (const link of [a1, a2]) {
    if (!link || link.url === here || !link.url.includes('/collections/')) continue;
    const cat = categories.find((c) => c.url === link.url);
    if (cat) mid = [{ title: cat.title, url: link.url }];
    else mid.push({ title: link.title, url: link.url });
  }
  if (categories.some((c) => c.url === here)) mid = [];
  return { products, mid };
}

export default function MlBreadcrumbs({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const collection = context.collection;
  const here = collection ? `/collections/${collection.handle}` : context.path;
  const menu = menuTrail(here, s.menu ?? 'main-menu', s.tree_menu ?? 'main-menu');
  const { products } = menu;
  let { mid } = menu;
  let productsUrl = products.url;

  if (s.use_catalogue) {
    let c1: Crumb | null = null;
    let c2: Crumb | null = null;
    let found = '';
    for (const n of CATALOGUE) {
      if (n.level === '1') {
        c1 = { title: n.title, url: n.url };
        c2 = null;
      } else if (n.level === '2') {
        c2 = { title: n.title, url: n.url };
      }
      if (n.level !== 'M' && n.url === here) {
        found = n.level;
        break;
      }
    }
    if (found) {
      productsUrl = '';
      mid = [];
      if ((found === '2' || found === '3') && c1) mid.push(c1);
      if (found === '3' && c2 && c2.url !== here) mid.push(c2);
    }
  }

  const isAll = here === ALL;
  const currentTitle = collection?.title ?? '';
  const trail: Crumb[] = [{ title: 'Home', url: '/' }];
  if (!isAll) {
    if (productsUrl) trail.push({ title: products.title, url: productsUrl });
    trail.push(...mid);
  }
  const json = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [...trail, { title: currentTitle, url: here }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.title, item: SHOP_URL + c.url })),
  };

  return (
    <>
      {s.show_trail !== false && (
        <nav className="ml-crumbs ml-sec" aria-label="Breadcrumb">
          <div className="ml-wrap">
            <ol className="ml-crumbs__list">
              {trail.map((c, i) => (
                <li key={i} className="ml-crumbs__item">
                  <a className="ml-crumbs__link" href={c.url}>
                    {c.title}
                  </a>
                </li>
              ))}
              <li className="ml-crumbs__item">
                <span className="ml-crumbs__current" aria-current="page">
                  {currentTitle}
                </span>
              </li>
            </ol>
          </div>
        </nav>
      )}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(json).replace(/</g, '\\u003c') }} />
      {s.show_back_to_top && <BackToTop />}
    </>
  );
}
