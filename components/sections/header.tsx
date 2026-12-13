import fs from 'node:fs';
import nodePath from 'node:path';
import type { CSSProperties } from 'react';
import { catalogue, industries as industryList, shopFile } from '@/components/layout/catalogue';
import { colorBrightness, contrastOverrideCss } from '@/components/layout/contrast';
import { imageUrl, settingImage, srcSet } from '@/lib/format';
import { catalogVersion, collectionProducts, searchProducts } from '@/lib/catalog';
import { themeSettings } from '@/lib/theme';
import { christmasDecorOn } from '@/lib/seasonal';
import { SantaHat } from '@/components/layout/ChristmasDecor';
import type { SectionProps } from './registry';
import { CartButton, CatalogueDrawer, CatalogueNav, HeaderComponent, type NavImage, type NavIndustry, type NavTop } from './header.client';

// Port of sections/header.liquid with the branches the configured settings reach
// (content/theme/sections/header-group.json):
// - _header-menu has ml_catalogue on, so the menu comes from snippets/ml-catalogue.liquid (no Shopify menu):
//   ml-catalogue-drawer in the top row (mobile), ml-catalogue-nav in the bottom row (desktop).
// - logo left, search right (top row), menu bottom row, no localization, sticky 'always', compact height.
// - header-actions: account (plain link, no shopify-account web component), saved items, cart drawer trigger.
// - The ml-search panel (components/layout) takes over the search buttons, like snippets/ml-search.liquid.

const SEARCH_ICON = (
  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none">
    <circle cx="9" cy="9" r="4.75" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" />
    <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="var(--icon-stroke-width)" d="m12.5 12.5 3.25 3.25" />
  </svg>
);

/** snippets/search.liquid, style 'modal', display_style 'icon' (+ the ml placeholder from ml-commerce). */
function SearchAction({ className }: { className: string }) {
  return (
    <search-button className={`search-action ${className}`}>
      <button type="button" className="button-unstyled header-actions__action" aria-label="Search" aria-haspopup="dialog">
        <span className="hidden">Search</span>
        <span className="svg-wrapper ">{SEARCH_ICON}</span>
        <span className="ml-search-ph" aria-hidden="true">
          Search workwear, uniforms, PPE and brands
        </span>
      </button>
    </search-button>
  );
}

/** Whether a menu link leads to at least one product. Pages (services) always count. */
const itemsCache = new Map<string, boolean>();
let itemsVersion = -1; // emptied when the catalogue is reloaded (lib/catalog-sync.ts)
function hasItems(link: string): boolean {
  if (itemsVersion !== catalogVersion()) {
    itemsCache.clear();
    itemsVersion = catalogVersion();
  }
  const known = itemsCache.get(link);
  if (known !== undefined) return known;
  const url = new URL(link, 'http://x');
  const col = url.pathname.match(/^\/collections\/([^/]+)$/);
  const found = col
    ? collectionProducts(col[1]).length > 0
    : url.pathname === '/search'
      ? searchProducts(url.searchParams.get('q') ?? '').length > 0
      : true;
  itemsCache.set(link, found);
  return found;
}

const LOGO_ASPECT = 1922 / 1687; // settings.logo (image_b55d5b37-…png) intrinsic size

/** A menu photo: the small WebP copies made by scripts/menu-images.mjs (the originals are 2880–3840 px JPEGs
 *  of up to 1.5 MB, shown at about 260 px), or the original when no copy has been made. */
function navImage(file: string, width: number): NavImage | null {
  const f = shopFile(file, width);
  if (!f) return null;
  const base = f.src.replace(/\.[a-z]+$/i, '');
  if (fs.existsSync(nodePath.join(process.cwd(), 'public', `${base}-640.webp`))) {
    return { src: `${base}-640.webp`, srcSet: `${base}-352.webp 352w, ${base}-640.webp 640w`, width: f.width, height: f.height };
  }
  return { src: imageUrl(f.src, width), srcSet: srcSet(f.src, [352, width]), width: f.width, height: f.height };
}

export default async function Header({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const theme = themeSettings();
  const id = section.id;
  const path = context.path;
  // The site's address for the structured data, from the setting rather than the request, so the shop pages can be
  // cached (pre-production test #6). Same setting as the sitemap and emails.
  const origin = (process.env.SITE_URL ?? 'https://mrloriku.com').replace(/\/$/, '');

  // Menu data (snippets/ml-catalogue.liquid, ml-industries.liquid)
  // Categories whose link would open an empty page are left out of the menu.
  const { tops: rawTops, merch } = catalogue();
  const tops: NavTop[] = rawTops
    .map((t) => ({
      title: t.title,
      code: t.code,
      link: t.link,
      card: navImage(t.image, 640),
      groups: t.groups
        .map((g) => ({ title: g.title, code: g.code, link: g.link, links: g.links.filter((l) => hasItems(l.link)) }))
        .filter((g) => g.links.length > 0 || hasItems(g.link)),
    }))
    .filter((t) => t.groups.length > 0 || hasItems(t.link));
  const inds: NavIndustry[] = industryList().industries.map((i) => ({ title: i.title, url: i.url, image: navImage(i.image, 480) }));
  const whatsapp = String(theme.ml_whatsapp || '67074077799').replace(/\+/g, '').replace(/ /g, '');

  // Sticky / colours
  const sticky = s.enable_sticky_header === 'always' ? 'always' : s.enable_sticky_header === 'scroll-up' ? 'scroll-up' : undefined;
  const bgTop: string = s.background_color_top || '#ffffff';
  const bgBottom: string = s.background_color_bottom || '#ffffff';
  const rgba = (hex: string) => {
    const n = hex.replace('#', '');
    return `rgba(${parseInt(n.slice(0, 2), 16)} ${parseInt(n.slice(2, 4), 16)} ${parseInt(n.slice(4, 6), 16)} / 1.0)`;
  };
  let bubble: { bg: string; text: string } | null = null;
  if (s.bubble_style === 'custom') {
    bubble = { bg: s.bubble_background_color || s.text_color_top || '#000000', text: s.bubble_text_color || s.background_color_top || '#ffffff' };
  } else if (s.text_color_top) {
    bubble = {
      bg: s.text_color_top,
      text: s.background_color_top || (colorBrightness(s.text_color_top) > 128 ? 'var(--palette-darkest)' : 'var(--palette-lightest)'),
    };
  } else if (s.background_color_top) {
    bubble = { bg: colorBrightness(bgTop) > 128 ? 'var(--palette-darkest)' : 'var(--palette-lightest)', text: bgTop };
  }
  const headerStyle = {
    '--color-background-top-row': rgba(bgTop),
    '--color-background-bottom-row': rgba(bgBottom),
    ...(bubble ? { '--cart-bubble-background': bubble.bg, '--cart-bubble-text': bubble.text } : {}),
  } as CSSProperties;
  const headerClass = ['header', s.section_height === 'compact' && ' header--compact'].filter(Boolean).join(' ');
  const themeColor = `rgb(${bgTop
    .replace('#', '')
    .match(/../g)!
    .map((x) => parseInt(x, 16))
    .join(' ')})`;

  const width = s.section_width ?? 'page-width';
  const topRowClass = [
    `header__row header__row--top color-${s.background_color_top ?? ''} section section--full-width-margin section--${width}`,
    s.divider_size === 'page-width' && 'divider--page-width',
    `color-custom-top-${id}`,
  ]
    .filter(Boolean)
    .join(' ');
  const topRowStyle = {
    '--border-bottom-width': `${s.divider_width ?? 0}px`,
    ...(s.divider_color ? { '--border-bottom-color': s.divider_color } : {}),
    '--border-bottom-width-mobile': `${s.border_width ?? 0}px`,
    '--border-bottom-color-mobile': s.bottom_border_color || 'var(--color-border)',
  } as CSSProperties;
  const bottomRowClass = `header__row header__row--bottom color-${s.background_color_bottom ?? ''} section section--full-width-margin section--${width} mobile:hidden color-custom-bottom-${id}`;
  const bottomRowStyle = {
    '--border-bottom-width': `${s.border_width ?? 0}px`,
    ...(s.bottom_border_color ? { '--border-bottom-color': s.bottom_border_color } : {}),
    // Text colour for the top-level menu items only (dropdown panels keep their own colours); see app.css
    ...(s.text_color_bottom ? { '--ml-menu-text': s.text_color_bottom } : {}),
  } as CSSProperties;

  // Logo (blocks/_header-logo.liquid)
  const logo = settingImage(theme.logo);
  const logoHeight = Number(theme.logo_height ?? 36);
  const logoHeightMobile = Number(theme.logo_height_mobile ?? 28);
  const logoStyle = {
    '--header-logo-image-width': `${Math.ceil(logoHeight * LOGO_ASPECT)}px`,
    '--header-logo-image-width-mobile': `${Math.ceil(logoHeightMobile * LOGO_ASPECT)}px`,
    '--header-logo-image-height': `${logoHeight}px`,
    '--header-logo-image-height-mobile': `${logoHeightMobile}px`,
  } as CSSProperties;
  const logoBlock = section.blocks?.['header-logo']?.settings ?? {};

  const organization = {
    '@context': 'https://schema.org',
    '@type': ['Organization', 'ClothingStore'],
    '@id': `${origin}/#store`,
    name: 'Mr. Loriku',
    ...(logo ? { logo: `${origin}${logo}`, image: `${origin}${logo}` } : {}),
    description: 'Uniforms, workwear, hi vis, safety boots and PPE, stocked and branded in Dili, Timor-Leste.',
    url: origin,
    telephone: '+670 7407 7799',
    email: 'sales@mrloriku.com',
    parentOrganization: { '@type': 'Organization', name: 'Branditall Unip. Lda' },
    address: {
      '@type': 'PostalAddress',
      streetAddress: 'Branditall Complex, Block F, Fatumeta, Hudi Laran',
      addressLocality: 'Dili',
      addressCountry: 'TL',
    },
    hasMap: 'https://www.google.com/maps?cid=1591322398391038428',
    areaServed: { '@type': 'Country', name: 'Timor-Leste' },
    currenciesAccepted: 'USD',
  };
  const submenuStyle = '.header__underlay { --color-submenu: rgb(255 255 255); }';
  const xmas = christmasDecorOn();

  return (
    <>
      <HeaderComponent className={headerClass} style={headerStyle} themeColor={themeColor} bubbleStyle={s.bubble_style ?? 'default'} sticky={sticky}>
        <div className="header__underlay header__underlay-closed" />
        <div className="header__underlay header__underlay-open" />

        <div className={topRowClass} style={topRowStyle}>
          <div className="header__columns spacing-style">
            <style>{contrastOverrideCss(`top-${id}`, s.background_color_top, s.text_color_top)}</style>
            <div className="header__column header__column--left" data-testid="header-top-left">
              <div className="header__drawer ml-cdrawer-wrap">
                <CatalogueDrawer tops={tops} merch={merch} industries={inds} whatsapp={whatsapp} />
              </div>
              <style>{submenuStyle}</style>
              <SearchAction className="search-action--hidden-on-menu" />
              <a
                href="/"
                className="size-style spacing-style header-logo"
                style={
                  {
                    '--padding-block-start': `${logoBlock['padding-block-start'] ?? 0}px`,
                    '--padding-block-end': `${logoBlock['padding-block-end'] ?? 0}px`,
                    '--font-family': 'var(--font-body--family)',
                    '--font-style': 'var(--font-body--style)',
                    '--font-weight': '600',
                  } as CSSProperties
                }
              >
                <span data-testid="header-logo" className={xmas ? 'ml-xmas-logo' : undefined}>
                  {logo ? (
                    <img
                      src={logo}
                      alt="Mr. Loriku - Home"
                      width={Math.round(logoHeight * LOGO_ASPECT)}
                      height={logoHeight}
                      className="header-logo__image"
                      style={logoStyle}
                    />
                  ) : (
                    'Mr. Loriku'
                  )}
                  {xmas ? <SantaHat /> : null}
                </span>
              </a>
            </div>
            <div className="header__column header__column--right" data-testid="header-top-right">
              {s.show_search ? <SearchAction className="search-action--hidden-on-drawer" /> : null}
              <header-actions>
                <a href="/favorites" className="header-actions__action ml-saved-link" aria-label="Favorites">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
                  </svg>
                  <span className="ml-saved-link__count" data-ml-saved-count="" hidden suppressHydrationWarning />
                </a>
                <CartButton asLink={theme.cart_type !== 'drawer'} />
                {/* Account last, on the far right (Han, 1 Dec 2026) */}
                <div className="account-button header-actions__action color-custom-popover">
                  {/* Shopify's <shopify-account> web component is replaced by a plain link */}
                  <a
                    href="/account"
                    className="account-button__link"
                    aria-label="Account"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 44, height: 44, color: 'inherit' }}
                  >
                    <span className="account-button__text header-actions__text-style hidden">Account</span>
                    <span aria-hidden="true">
                      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="17" viewBox="0 0 15 17" fill="none" className="account-button__icon">
                        <path
                          stroke="currentColor"
                          strokeLinejoin="round"
                          strokeWidth="var(--icon-stroke-width)"
                          d="M10.375 3.813a3.063 3.063 0 1 1-6.125 0 3.063 3.063 0 0 1 6.125 0ZM7.313 9.5c-3.667 0-6.24 2.691-6.563 6.125h13.125C13.552 12.191 10.979 9.5 7.312 9.5Z"
                        />
                      </svg>
                    </span>
                  </a>
                </div>
              </header-actions>
            </div>
          </div>
        </div>

        {s.menu_row === 'bottom' ? (
          <div className={bottomRowClass} style={bottomRowStyle}>
            <div className="header__columns spacing-style">
              <div className="header__column header__column--center" data-testid="header-bottom-center">
                <CatalogueNav tops={tops} merch={merch} industries={inds} path={path} />
                <style>{submenuStyle}</style>
              </div>
            </div>
          </div>
        ) : null}

        <div className="ml-msearch">
          <search-button className="search-action ml-msearch__wrap">
            <button type="button" className="button-unstyled header-actions__action ml-msearch__bar" aria-label="Search" aria-haspopup="dialog">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span>Search workwear, uniforms, PPE and brands</span>
            </button>
          </search-button>
        </div>
      </HeaderComponent>
      {/* Structured data after the header element: placed before it, React's hydration lost its place. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organization) }} />
    </>
  );
}
