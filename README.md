# Mr. Loriku V2 storefront

Next.js 15 + React 19 rebuild of the Mr. Loriku Shopify storefront, ported from the Shopify theme in
`../Draft theme` (Horizon 4.1.5 + custom `ml-*` sections). See `PORTING.md` for how the port is structured.

```bash
npm install
npm run dev
```

## Database

Products, variants, images and collections live in a PostgreSQL 17 database (production: on the GoDaddy
VPS). Connection details go in `.env.local` (not committed; see `.env.example`):

```
DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/DATABASE
```

Locally PostgreSQL runs from Homebrew (`brew services start postgresql@17`).

| Command | What it does |
|---|---|
| `npm run db:migrate` | Creates or updates the tables (from `lib/db/migrations`) |
| `npm run db:import` | Replaces the catalogue in the database with the export in `data/` |
| `npm run db:studio` | Opens a browser view of the database to look around or edit rows |

The server loads the catalogue from the database when it starts, so restart it after changing products
in the database. If the database can't be reached it falls back to the JSON files in `data/`.
Table definitions are in `lib/db/schema.ts`; after changing them run `npm run db:generate` then `npm run db:migrate`.

## Folders

| Path | What it holds |
|---|---|
| `app/` | Routes: `/`, `/collections`, `/collections/[handle]`, `/products/[handle]`, `/pages/[handle]`, `/search`, `/cart`, `app/api/*` form endpoints |
| `components/sections/` | One React component per Shopify section type, rendered from the JSON templates |
| `content/theme/` | The theme's JSON templates, section groups and settings, unchanged from Shopify |
| `data/` | Catalogue export from the Shopify storefront (products, collections, menus, pages). Refresh with `node scripts/export-shopify.mjs`, then `npm run db:import` |
| `lib/` | Data access (`catalog.ts`), theme content (`theme.ts`), cart state (`cart.tsx`), formatting helpers |
| `public/` | Theme assets, store images and Inter font files |
| `.reference/` | Rendered HTML of the Shopify dev theme, used to check the port. Not served |

## Not done yet (needs the new backend)

- Checkout, payments and orders. The cart lives in the browser (localStorage).
- Customer accounts.
- Form endpoints in `app/api/*` validate and return OK but don't send or store anything (`TODO(backend)`).
- Product images still load from Shopify's CDN (`cdn.shopify.com`); move them before closing the Shopify store.
- 405 of the 407 Shopify URL redirects (only the two the menus use are in `next.config.ts`).
- Blog pages (no blog content was exported).
