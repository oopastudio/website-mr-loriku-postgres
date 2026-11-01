# Notes

Running log of decisions, assumptions, progress and next steps for the backend build (`mr-loriku-backend-build.md`).

## Status

| Milestone | Status |
|---|---|
| M0 Audit | Done (AUDIT.md, MIGRATION_PLAN.md, this file) |
| B0.2 Move to PostgreSQL | **Done locally** 2026-11-01 |
| B0.1 Baseline commit | Done 2026-11-01 on `feature/m0-baseline` (local only, no remote yet) |
| B0.3, B0.4 Staging database, backups, checks | **Done locally** 2026-11-01 (VPS and GitHub CI later) |
| M1 Foundation | Not started |

## Decisions needed from Han before M1

1. ~~Database engine~~: decided, PostgreSQL (see below).
2. ~~Hosting~~: decided, GoDaddy VPS (see below). Still open: VPS plan and region, who administers it, and the backup target for nightly backups and point-in-time recovery.
3. ~~Committing the current site~~: done on `feature/m0-baseline`. Still open: a GitHub repository to push to, so pull requests and CI can run.
4. **Full Shopify export**: drafts, archived products, the 407 URL redirects, customers and orders need a Shopify Admin API token (custom app) or CSV exports from Shopify admin. Which, and who provides it?
5. Open decisions in spec section 11 (stock outside the shop, tenders, tax, tills, default language, brand, WhatsApp owner, payment gateway, translations, exchange rates) and the four added in section 12. Until answered, the A7 defaults below apply.

## Decisions made so far

| Date | Decision | By |
|---|---|---|
| 2026-10-30 | Rebuild the storefront in Next.js + React, ported faithfully from the Shopify "Draft theme" | Nandi |
| 2026-10-31 | MariaDB/MySQL chosen for the catalogue database because of GoDaddy hosting (made before this brief; superseded by decision 1 above) | Nandi |
| 2026-10-31 | Import only the already-exported published catalogue for now (2,356 products) | Nandi |
| 2026-11-01 | **PostgreSQL** (MIGRATION_PLAN.md option A) | Nandi |
| 2026-11-01 | **Hosting on a GoDaddy VPS**, running the Next.js app and PostgreSQL together (option A.2): backups and point-in-time recovery are ours to set up (WAL archiving to off-server storage) | Nandi |
| 2026-11-01 | **Run everything locally first**: no GitHub remote or VPS yet; local staging database, local backups and `npm run check` stand in for staging, backups and CI until then | Nandi |
| 2026-11-01 | Drizzle ORM (the spec allows Prisma or Drizzle; Drizzle has no binary engine and is already in use) | Assumed, confirm with Han |

## Defaults in use (brief A7)

None used yet: they apply from M1. When used they'll be listed here: one location (the shop, `DIL-01`); tenders cash, bank transfer, store credit; tax rate per location, default 0; default language Tetun; exchange rates entered manually; credit hold at 30 days overdue; 30-minute pickup slots; CSV accounting export; labels as 50 × 25 mm PDF.

## Assumptions

- Han approves milestones; Nandi runs the build day to day.
- The category tree and codes hard-coded in `components/layout/catalogue.ts` are the intended starting tree (they match spec section 2).
- Product ids, variant ids and handles from Shopify are kept as the primary keys of the migrated catalogue, so existing links keep working.

## Done

- 2026-11-01 M0: audited the stack, database (tables, columns, keys, indexes, exact row counts), frontend data flow and entity mapping; listed 17 conflicts and risks; wrote the migration plan with the database decision. No code or schema changes.

- 2026-11-01 B0.2: moved the catalogue database from MariaDB to PostgreSQL 17 (local, Homebrew). Drizzle schema converted to `pg-core` (jsonb, timestamptz, numeric); migration `0000_init` regenerated for PostgreSQL; catalogue re-imported with matching counts (2,356 products, 47,546 variants, 14,429 images, 4,564 options, 305 collections, 22,558 collection links); site verified loading from PostgreSQL (home, collection, product, search, favorites, content page, `/api/products` all 200). `mysql2` removed; added `.env.example`. The MariaDB database `mrloriku` is untouched and its address is kept, commented out, in `.env.local` until this move is confirmed.

- 2026-11-01 B0.3/B0.4 locally: staging database `mrloriku_staging` (migrated and imported; `STAGING_DATABASE_URL` in `.env.local`); `scripts/db-backup.sh` (`npm run db:backup`) with backup, restore and list, round trip tested on staging (deleted 22,558 rows, restored all); `npm run check` runs type check, lint, `drizzle-kit check` and a production build into `.next-check`; production build run locally on port 3002 and 17 routes smoke-tested (200s, 404 for a missing page, 422 for an invalid contact form), catalogue loaded from PostgreSQL.

## How to run locally

```bash
brew services start postgresql@17     # database (starts automatically after the first time)
npm run dev                           # site on http://localhost:3000 (or -- -p 3001)
npm run check                         # everything CI will run
npm run db:backup                     # back up the main database (add "staging" via scripts/db-backup.sh backup staging)
```

## Next

1. Decide the Shopify export route (decision 4) and create the GitHub repository.
2. Push `feature/m0-baseline` and open the pull request (B0.1).
3. Later, when the VPS and GitHub exist: PostgreSQL 17 and Node on the VPS, staging and production databases, nightly backups and WAL archiving (B0.3); GitHub CI running `npm run check` (B0.4).
4. After the move is confirmed: drop the old MariaDB database (separate approval).
5. M1 Foundation on `feature/m1-foundation`.
