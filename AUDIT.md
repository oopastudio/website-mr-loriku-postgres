# Audit: Mr. Loriku website (V2) before the backend build

Milestone 0, written 2026-11-01. Documents only: nothing in the code or database was changed for this audit.

> **Update 2026-11-01:** after this audit the database was moved to PostgreSQL 17 (decision recorded in NOTES.md). Table structure and row counts below are unchanged; MariaDB-specific details (engine, `mysql2`, column types like `tinyint`/`longtext`) now read as PostgreSQL equivalents (`boolean`, `jsonb`, `timestamptz`).
Source of truth for what to build: `mr-loriku-backend-build.md` (Part B). Conflicts with it are listed in section 6.

## 1. Stack

| Item | Current state |
|---|---|
| Framework | Next.js 15.5.28, **App Router**, React 19.1.0 |
| Language | TypeScript 5, `strict: true` |
| Styling | Plain CSS ported from the Shopify Horizon theme (`app/styles/*.css`), no Tailwind, no design-token layer. Brand orange `#e8501f`, Inter font |
| Package manager | npm (`package-lock.json`), Node 25.9 locally |
| Data access | Drizzle ORM 0.45 + `mysql2` driver; migrations with drizzle-kit (`lib/db/migrations`) |
| Hosting and deployment | **None yet.** Runs locally (`npm run dev`, port 3001). Intended host discussed: GoDaddy. No CI, no preview deployments |
| Source control | Git repo with one commit (`Initial commit from Create Next App`). **All V2 work is uncommitted on `main`** |
| Auth | **None.** `/account/login`, `/register`, `/reset` are UI only; `app/api/account/[action]` validates input and returns 501 "accounts not switched on yet" |
| Tests | **None** (no unit, integration or end-to-end tests) |
| i18n | None. English only, no `/tet` or `/en` URL prefixes |
| Environment variables | `DATABASE_URL` (in `.env.local`, git-ignored); `STORE_URL` (optional, export script only); `NODE_ENV`, `NEXT_RUNTIME` (framework). No `.env.example` yet |

How the site was built: a faithful port of the Shopify theme ("Draft theme" folder). Page layouts come from the theme's JSON templates in `content/theme/`, rendered section by section by `components/Sections.tsx`; the homepage was later redesigned (Myer-style sections).

## 2. Database

| Item | Current state |
|---|---|
| Engine | **MariaDB 12.3.3** (MySQL-compatible), local Homebrew server on the developer's Mac |
| Database / user | `mrloriku` / `mrloriku@localhost` (password in `.env.local`) |
| Connection | Drizzle over a `mysql2` pool (`lib/db/client.ts`) |
| Migrations | One: `lib/db/migrations/0000_init.sql` (tracked in `__drizzle_migrations`) |
| Backups, staging, PITR | None |
| Row-level security | Not available in MariaDB; none in place |

Row counts are exact (`count(*)`), 2026-11-01.

### products (2,356 rows)
| Column | Type | Null | Key / default |
|---|---|---|---|
| id | bigint unsigned | no | PK (Shopify product id) |
| handle | varchar(255) | no | unique |
| title | varchar(500) | no | |
| body_html | text | no | |
| vendor | varchar(255) | no | index, default '' |
| product_type | varchar(255) | no | index, default '' |
| tags | json (longtext) | no | |
| status | varchar(20) | no | default 'active' (all rows active) |
| published_at | datetime | yes | |
| created_at | datetime | no | |
| updated_at | datetime | no | |

### product_options (4,564 rows)
| Column | Type | Null | Key |
|---|---|---|---|
| product_id | bigint unsigned | no | PK part 1 |
| position | int | no | PK part 2 |
| name | varchar(255) | no | |
| values | json | no | |

### variants (47,546 rows)
| Column | Type | Null | Key / default |
|---|---|---|---|
| id | bigint unsigned | no | PK (Shopify variant id) |
| product_id | bigint unsigned | no | index |
| position | int | no | |
| title | varchar(255) | no | |
| option1 / option2 / option3 | varchar(255) | yes | |
| sku | varchar(255) | yes | index (**not unique**) |
| price | decimal(10,2) | no | dollars |
| compare_at_price | decimal(10,2) | yes | dollars |
| available | tinyint(1) | no | default 1 (in stock yes/no only) |
| image_id | bigint unsigned | yes | |
| grams | int | no | default 0 |
| requires_shipping | tinyint(1) | no | default 1 |
| taxable | tinyint(1) | no | default 1 |

### product_images (14,429 rows)
| Column | Type | Null | Key / default |
|---|---|---|---|
| id | bigint unsigned | no | PK part 2 (Shopify image id; 29 images are shared by several products) |
| product_id | bigint unsigned | no | PK part 1 |
| position | int | no | |
| src | varchar(1000) | no | URL on Shopify's CDN (`cdn.shopify.com`) |
| width / height | int | no | default 0 |
| alt | varchar(500) | yes | |
| variant_ids | json | no | |

### collections (305 rows)
| Column | Type | Null | Key |
|---|---|---|---|
| id | bigint unsigned | no | PK (Shopify collection id) |
| handle | varchar(255) | no | unique |
| title | varchar(255) | no | |
| description | text | no | |
| image_src / image_alt | varchar | yes | |
| image_width / image_height | int | yes | |
| published_at / updated_at | datetime | yes | |

### collection_products (22,558 rows)
| Column | Type | Null | Key |
|---|---|---|---|
| collection_id | bigint unsigned | no | PK part 1 |
| product_id | bigint unsigned | no | PK part 2, index |
| position | int | no | |

No foreign keys are declared. No `organisation_id` or `location_id` on any table.

### Data that is not in the database
| Data | Where it lives |
|---|---|
| Menus (site menu, main menu, footer) | `data/menus.json` |
| Content pages (about, contact, embroidery ...) | `data/pages.json` + page templates in `content/theme/templates/page.*.json` |
| Category tree (Workwear, Uniforms, PPE, Workplace safety, Accessories, Services) with codes WRK/UNI/PPE/SAF/ACC/SRV | Hard-coded text in `components/layout/catalogue.ts` and `components/collection/catalogue.ts`; matches the spec's tree and codes |
| Industries and suggested kits | Hard-coded in `components/layout/catalogue.ts` and `components/sections/ml-industries.ts` |
| Theme settings, homepage layout | `content/theme/` JSON |
| Cart, favorites | Browser localStorage (`ml-cart-v1`, `ml-saved`) |
| Product images | Shopify CDN URLs; theme and banner images in `public/` |

### Where the catalogue came from
Exported from the public Shopify storefront (`scripts/export-shopify.mjs`): only **published** products (2,356 of the store's 4,191). No drafts or archived products, stock quantities, costs, barcodes, metafields, customers, orders or suppliers. Imported with `npm run db:import` (`scripts/import-catalog.ts`), which replaces the catalogue tables in one transaction.

## 3. Frontend data flow

The server loads the whole catalogue from the database **once at start-up** (`instrumentation.ts` → `lib/db/load-catalog.ts`) into memory; `lib/catalog.ts` serves it synchronously and falls back to `data/*.json` if the database is unreachable. A restart is needed to see database changes.

| Route | Reads | Writes | Tables (via `lib/catalog.ts`) |
|---|---|---|---|
| `/` | Catalogue, theme templates | none | products, variants, product_images, collections, collection_products |
| `/collections` | Collection list | none | collections |
| `/collections/[handle]` | Collection + products, filters, sort, pagination | none | all catalogue tables |
| `/products/[handle]` | Product, variants, images, related products | none | all catalogue tables |
| `/pages/[handle]` | `data/pages.json`, page templates | none | none |
| `/search` | Product search (in-memory) | none | products, variants |
| `/cart`, cart drawer | localStorage | localStorage | none |
| `/checkout` | Placeholder page | none | none |
| `/favorites` | localStorage + `/api/products` | localStorage | products, variants, product_images |
| `/account/login`, `/register`, `/reset` | none | POST `/api/account/[action]` | none |
| `GET /api/search` | Search suggestions | none | products, collections |
| `GET /api/products?handles=` | Live product details | none | products, variants, images |
| `GET /api/quote/search` | Product lookup for the quote form | none | products, variants |
| `POST /api/contact`, `/api/quote`, `/api/newsletter` | none | **Validate only, nothing stored or sent** | none |
| `POST /api/quote/upload` | none | Validates file, **not stored** | none |
| `POST /api/account/[action]` | none | Validates, returns 501 | none |

Product pages also build a "Customize" branding request (embroidery or UV DTF sticker) client-side; it is stored only as cart line properties in localStorage.

## 4. Entity mapping (Part B → current database)

Sections 2, 5, 6, 7 and 12 of the spec.

| Spec entity | Status | Notes |
|---|---|---|
| Organisation | missing | |
| Location | missing | |
| Settings, numbering sequences, currencies, exchange rates | missing | |
| Category | missing (in code) | Tree and codes exist as hard-coded text; products are not linked to categories, only to Shopify collections |
| AttributeDefinition, CategoryAttribute, ProductAttributeValue | missing | Size/colour exist only as variant option values |
| Product | partial | Has title, type, vendor, status, tags. Missing: `title_tet`/`title_en`, `category_id`, `organisation_id`. Title is single-language |
| ProductOption | match | product_id, name, position, values[] |
| Variant | partial | Missing: unique SKU (see risks), `barcode`, `price_cents`/`compare_at_cents` (stored as decimal dollars). Has Shopify-only fields (grams, requires_shipping, taxable) |
| StockItem | missing | No cost data at all |
| StockLevel | missing | Only `variants.available` (boolean) |
| LedgerEntry, lots, stock counts | missing | |
| Collection | partial | Manual membership only; missing `kind`, `rules`. 305 Shopify collections, many overlapping the category tree |
| PriceList | missing | |
| Customer, Account, Company, CompanyUser, CompanyAddress | missing | |
| Order, OrderLine, Payment, Return, CashSession | missing | |
| Quote, Invoice, credit notes, deposits, promotions | missing | Quote form exists in the UI only |
| Supplier, PurchaseOrder, Transfer, Shipment | missing | |
| Staff, Role, permissions, devices, AuditEvent | missing | |
| ApprovalRequest, Notification | missing | |
| DeliveryDocket and lines | missing | |
| Tender, TenderDocument, CompanyDocument | missing | |
| Customisation jobs, proofs | missing | Branding choices exist only as cart line text |
| Outbox, jobs, idempotency keys | missing | |

## 5. What already lines up with the spec

- Next.js App Router, TypeScript strict, Drizzle (one of the two ORMs the spec allows).
- Category tree and three-letter codes in the code match section 2 exactly, which makes seeding Category straightforward.
- Industry collections and merchandising collections (New arrivals, Bestsellers, Clearance) exist.
- Product ids, handles and image ids are kept from Shopify, so old links and redirects can be honoured.

## 6. Conflicts and risks

| # | Finding | Spec says | Impact |
|---|---|---|---|
| 1 | Database is **MariaDB**, chosen earlier for GoDaddy hosting | PostgreSQL with row-level security, Postgres job queue, full-text + trigram search, point-in-time recovery | Decision needed before any schema work (see MIGRATION_PLAN.md) |
| 2 | Money stored as **decimal dollars** (`decimal(10,2)`) | Integer minor units + currency code | Add `*_cents` columns and backfill; adapter keeps pages working |
| 3 | **SKUs are not unique**: 35,892 of 47,546 variants share a SKU with another variant (Shopify gave every size the product's style code); 372 have no SKU | SKU unique, format `CAT-SUB-STYLE-COL-SIZE` | New SKUs must be generated; keep current codes as supplier codes |
| 4 | No stock quantities, costs, locations or ledger; only an in-stock flag | Stock per location and lot, ledger, average cost | Opening stock must come from a physical stock count; costs from supplier invoices |
| 5 | Products aren't in a category; only in Shopify collections (avg ~10 each) | Exactly one lowest-level category per product | Mapping needs a rule pass plus a manual review list (73 products also have no product type) |
| 6 | Only published products exported (2,356 of 4,191) | Full catalogue import | Drafts and archived products need a Shopify Admin API token or a CSV export from Shopify admin |
| 7 | Product images hot-linked from Shopify's CDN | Object storage, `{style}-{view}-{n}.webp` | Images disappear when Shopify closes; must be copied before cancelling Shopify |
| 8 | Catalogue loaded into memory at start-up | Live stock, prices per account | Fine for the read-only catalogue; stock badges and account prices must read live (per request, cached briefly) once stock exists |
| 9 | No `organisation_id` / `location_id` anywhere | On every table, enforced by RLS | Additive columns + backfill with the single organisation |
| 10 | Single-language content, no `/tet` `/en` URLs | Tetun and English everywhere, locale prefixes | URL change on every public page; needs 301s and hreflang |
| 11 | Styling is ported Shopify CSS, not Tailwind tokens | Tailwind with design-system tokens | New surfaces (back office, till, portal) can use Tailwind; the public site's CSS stays as is (brief rule A1.5: don't redesign) |
| 12 | Public routes are not in route groups (`app/(public)`) | `(public)`, `(portal)`, `(admin)`, `(till)` | Moving files into a group doesn't change URLs; low risk |
| 13 | No tests, no CI, no staging, no backups | Required by the definition of done | Set up in M1 |
| 14 | All V2 work uncommitted on `main` | Branch per milestone, never push to main | Commit the current site to a baseline branch before M1 |
| 15 | Forms (contact, quote, newsletter, upload) accept input and discard it | Stored, routed, notified via outbox | Customers could submit and lose data if deployed as is |
| 16 | GoDaddy shared hosting runs Node apps poorly or not at all | Hosting near Dili (Singapore/Sydney), managed DB with PITR, staging + production | Hosting decision tied to finding 1 |
| 17 | 407 Shopify URL redirects not imported (2 hard-coded) | 301s preserved | Import with the backend (Shopify Admin export) |
