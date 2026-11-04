# Porting the Shopify theme to Next.js

V2 is a Next.js 15 (App Router, React 19, TypeScript) rebuild of the Mr. Loriku storefront. The source is the
Shopify theme in `../Draft theme` (Horizon 4.1.5 plus custom `ml-*` sections and snippets). The goal is a
**faithful port**: same markup, same class names, same look and behaviour. No redesign.

## How it fits together

- `content/theme/templates/*.json`, `content/theme/sections/{header,footer}-group.json`: the theme's JSON templates,
  unchanged. `components/Sections.tsx` renders one section per entry, wrapped like Shopify does
  (`<div|section id="shopify-section-{id}" class="shopify-section ...">`).
- `components/sections/<type>.tsx`: one file per section type, default export, props `SectionProps`
  (`section` = `{ id, type, settings, blocks, block_order }`, `context` = page info: `template`, `path`,
  `searchParams`, `product?`, `collection?`, `page?`, `searchTerms?`). Registered in `components/sections/registry.tsx`.
- Styles: **all theme CSS is already global** (`app/styles/base.css`, `compiled.css` = every `{% stylesheet %}`
  in the theme, `theme-inline.css` = the inline `<style>` blocks of the homepage incl. product-rail, industry-tabs,
  editorial, service-strip, WhatsApp and search). So emit the same class names and the CSS just works.
  A section that prints its own `<style>`/`{% style %}` with values from settings: render that as a `<style>` tag
  in the component (React 19 hoists/dedupes `<style href precedence>`; a plain `<style>` inline is fine too).
  Only put new CSS in `app/styles/app.css` if the port truly needs it.
- Data: `lib/catalog.ts` (server only): `getProduct`, `getCollection`, `collectionProducts`, `allProducts`,
  `getMenu`, `getPage`, `listProducts` + `parseListingQuery` (sort/filter/paginate, Shopify-style params),
  `searchProducts`. Shapes in `lib/types.ts` (public Shopify `products.json` shape: prices are strings in dollars,
  `variants[].available`, `images[].src` on cdn.shopify.com, `options[]`).
- Helpers in `lib/format.ts`: `resolveLink` (`shopify://collections/x` -> `/collections/x`), `settingImage`
  (`shopify://shop_images/x.jpg` -> `/shop-images/x.jpg`), `assetUrl` (`'x.jpg' | asset_url` -> `/assets/x.jpg`),
  `imageUrl(src, width)` / `srcSet` (Shopify CDN resizing), `money`, `stripHtml`, `handleize`, `cx`.
  `lib/theme.ts`: `blocksOf(section)` (ordered enabled blocks), `themeSettings()` (settings_data current, e.g.
  `ml_whatsapp`), `loadTemplate`, `loadGroup`.
- Cart: `lib/cart.tsx` client context (`useCart()`: `lines`, `count`, `subtotal`, `add`, `update`, `remove`,
  `open`, `close`, `isOpen`, `note`). localStorage for now; checkout is a backend task.
- Shared product card: `components/product/ProductCard.tsx` (`<ProductCard product={p} />`), used by every grid/rail.

## Rules

- Server components by default. Interactivity (sliders, tabs, drawers, popups, forms, variant picking) goes in a
  small `'use client'` component next to the section (e.g. `components/sections/ml-billboards.client.tsx`).
  Replace Horizon/`ml-*` web-component JS with React state/effects. Keep the custom element tag names
  (`<product-card>`, `<slideshow-component>`, ...) when CSS targets them; in TSX write them as-is (a global
  JSX intrinsic declaration in `components/custom-elements.d.ts` allows any `*-*` tag).
- Use `className`, `htmlFor`, style objects (`style={{ '--x': v } as React.CSSProperties}`), and plain `<img>`
  (with `loading="lazy"`, width/height, srcset) to keep the theme's markup. Don't use next/image.
- Liquid translations (`'key' | t`): use the English string from `../Draft theme/locales/en.default.json`.
- Things that need a backend (contact/quote/newsletter forms, customer accounts, checkout): build the UI and submit
  to a Next route handler under `app/api/...` that validates and returns `{ ok: true }`, with a `// TODO(backend)`.
- Visual reference: rendered HTML of the live dev theme for each page type is in
  `.reference/shopify-dev-preview/*.html`. Match its DOM/classes for your sections. Don't copy the HTML
  wholesale: build it from settings/data like the Liquid does.
- Only edit files in your assigned scope. Don't edit `lib/*`, `registry.tsx`, `Sections.tsx`, other agents'
  sections, or the global CSS files. If you need a shared helper, put it in your own file and say so in your report.
- Check your work: `npx tsc --noEmit` must pass for your files, and `curl -s http://localhost:3001/<route>`
  (dev server is already running on port 3001; do not start another) must return 200 with your section's markup
  and no `data-todo-section` for your types.
