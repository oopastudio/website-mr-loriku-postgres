# Notes

Running log of decisions, assumptions, progress and next steps for the backend build (`mr-loriku-backend-build.md`).

## Status

| Milestone | Status |
|---|---|
| M0 Audit | Done (AUDIT.md, MIGRATION_PLAN.md, this file) |
| B0.2 Move to PostgreSQL | **Done locally** 2026-11-01 |
| B0.1 Baseline commit | Done 2026-11-01 on `feature/m0-baseline` (local only, no remote yet) |
| B0.3, B0.4 Staging database, backups, checks | **Done locally** 2026-11-01 (VPS and GitHub CI later) |
| M1 Foundation | **Built locally** 2026-11-01 on `feature/m1-foundation`, awaiting Han's approval |
| M2 Catalogue and inventory | **Built locally** 2026-11-01 on `feature/m2-catalogue-inventory` (branched from M1, started before M1's approval at Nandi's request), awaiting Han's approval |
| M3 Till and approvals | **Built locally** 2026-11-01 on `feature/m3-till-approvals` (branched from M2), awaiting Han's approval |
| M4 Finance basics and reporting | **Built locally** 2026-11-01 on `feature/m4-finance-reporting` (branched from M3), awaiting Han's approval |
| M5 Purchasing, accounts and reporting | **Built locally** 2026-11-01 on `feature/m5-purchasing` (branched from M4), awaiting Han's approval |
| M6 Portal and orders | **Built locally** 2026-11-01 on `feature/m6-portal-orders` (branched from M5), awaiting Han's approval |
| M7 Connectors, reorder suggestions, insights | **Built locally** 2026-11-01 on `feature/m7-connectors-insights` (branched from M6, at Nandi's request before M1–M6 approval), awaiting Han's approval |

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

Seeded as settings in M1 (`lib/settings/defaults.ts`, editable by the Owner in the back office): one location (the shop, `DIL-01`, Asia/Dili); tenders cash, bank transfer, store credit; sales tax 0%; default language Tetun; exchange rates entered manually; credit hold at 30 days overdue; 30-minute pickup slots, 5 orders each; CSV journal export; labels 50 × 25 mm. Currencies USD (base), EUR, AUD.

Other values M1 had to pick (not in A7, confirm with Han):

| Setting | Default |
|---|---|
| Manager's purchase-order approval limit | $500 |
| Accountant export rows before approval | 5,000 |
| Till idle lock | 120 seconds (spec section 4: 2 minutes) |
| Cash discrepancy that needs a note | $5 |
| Sign-in lockout | 5 failures per account (password, two-factor or PIN) or 30 per IP in 15 minutes |
| Two-factor | TOTP (authenticator app), 6 digits, 30 s, one step of clock drift; must be finished within 10 minutes of the password |
| Back-office session | 12 hours idle (spec), cookie HttpOnly, SameSite=Strict, Secure and `__Host-` in production |
| Passwords | Argon2id (19 MiB, 2 iterations), at least 10 characters |

## Assumptions

- Han approves milestones; Nandi runs the build day to day.
- The category tree and codes hard-coded in `components/layout/catalogue.ts` are the intended starting tree (they match spec section 2).
- Product ids, variant ids and handles from Shopify are kept as the primary keys of the migrated catalogue, so existing links keep working.
- **Who reads the audit log**: the spec's tables don't say. M1 adds `audit.view` for Owner and Manager. Confirm.
- **Viewing products and stock**: not in the spec's tables either. M2 adds `product.view` and `stock.view` for every role (the till needs lookups); every change stays controlled. Confirm.
- **Category placement**: imported products are placed by the storefront collection they belong to (first match in menu order). 1,005 of 2,356 were placed; 1,351 are listed under Products › "Needs a category" for staff to move (bulk move supported). Level-3 category codes the spec doesn't give were derived from the names and are now fixed. Category and attribute Tetun names are still the English ones, marked "to translate".
- **Opening stock**: the Shopify export has no quantities, so every item starts at zero. Opening stock goes in through a stock count (approved by a second person) or an Owner/Manager correction, each with its lot.
- **Logistics stock adjustments** need approval per the matrix; until approval requests exist (M3) the screen tells them to ask a Manager.
- **Labels** print from the browser at 50 × 25 mm (Code 128 barcode of the barcode, else the SKU; lot and expiry), and "Save as PDF" gives the PDF.
- **Till trust model**: the till authenticates as a registered device (device key, revocable; a revoked device wipes its local data). Staff are identified on the till by their PIN; offline, the till checks a PBKDF2 copy of each PIN it holds encrypted. Operations carry the staff id and, when made online, a signed staff token issued at PIN unlock (`modules/sales/staff-token.ts`, 12 h, bound to the device); the server refuses a missing or mismatched token on online work. Work done offline is accepted and flagged "staff unverified" (29 Nov test, R2-H7). Every rule (permissions, approvals, amounts) is checked again on the server when the operation syncs.
- **PINs are unique** per business (spec section 4): enforced with a keyed hash, so the till can tell who typed a PIN without asking for a name.
- **Till numbers count across the business** (DIL-01-T1, then BAU-01-T2…), so the short form on receipts (T1, T2) never repeats between locations.
- **Returns and exchanges** are in M6 with the portal, where the spec describes them in full; M3 has voids of same-day till sales. A Cashier who needs a void asks a Manager, who voids with their own PIN (the till only shows Void to roles allowed to).
- **Discounts**: for Cashier and Sales Staff every discount needs approval unless Settings › "Discount staff can give without approval" is raised (default 0%). A price change or custom item needs approval the same way.
- **Offline**: tenders are cash, bank transfer reference and store credit (mobile wallets need a connection); cash-outs and voids need a connection; the till stops selling after the offline limit (default 24 hours). A sale made offline is always recorded when it syncs; if stock was short it is flagged (stock conflict) and Managers and Logistics are notified, never silently overwritten.
- **Receipts** print from the browser on 58 or 80 mm printers; emailed receipts come with the email provider (open decision 8).
- **Bank transfers**: a till transfer with a reference counts as received; without one it waits for the statement and the sale shows unpaid until matched. Statement CSVs are read flexibly (Date, Description, Reference, Amount or Credit columns; day-first dates as local banks print them). Matching needs the sale number in the description or reference and the exact amount; anything else is matched or set aside by hand, with a note. Accounts default to BNCTL and Mandiri (Settings).
- **Period lock**: the Accountant or Owner closes a month that has ended; only the Owner reopens, with a reason. The database refuses any sale, payment, cash movement, cash session or stock movement dated in a closed month; a till sale made offline in a closed month posts today, flagged "posted after close".
- **Reports** follow Shopify's definitions (spec section 8). Gross profit counts only lines with a cost; costs arrive with purchasing (M5), so most profit shows as "net without cost" for now. Report access follows the report.view scopes: Cashier sees their own sales, Sales Staff sales and products, Logistics stock, Accountant tenders and stock value, Owner and Manager everything.
- **End-of-day summary** goes to the Owner in-app (and email via the outbox) once a day after closing time, Settings › 21:00 by default; daily alerts cover lots expiring in 90 and 30 days and bank lines unmatched for 2 days. The worker (`npm run worker`) must be running for these.
- **Offboarding** also withdraws the person's open approval requests and tells Managers about a cash session they left open. Devices aren't assigned to people yet, so there are none to disable; tenders get reassigned when tenders arrive (M6).
- **Prices**: integer cents columns were added and filled from the dollar prices; the storefront still reads dollars until it's wired to the backend (M6).
- **Tetun strings** (role names in `lib/permissions/matrix.ts`, back-office text in `lib/i18n`) are first drafts; a Tetun speaker should check them before launch.
- **Email goes through Resend** (decided 2 Nov 2026, free plan: 3,000 a month, 100 a day). `lib/email/send.ts` posts each outbox email to Resend's API with the outbox id as idempotency key; templates are in `lib/email/templates.ts` (English only for now). Without `RESEND_API_KEY` emails go to the worker's log and count as sent. Push still has no provider and is logged.
- **Role matrix is code, not a screen**: the back office shows it read-only; changing it is an edit to `lib/permissions/matrix.ts` plus `npm run db:seed`, and the generated tests follow. Prevents silent drift.
- **Devices** get a one-time device key at registration (only its hash is stored); the till will present it from M3.
- **Purchasing money**: amounts are stored in the supplier's currency with a dated rate (USD for one unit). A purchase order takes the rate on the day it's approved, for the estimate and the Manager's approval limit; stock is costed at the rate on the day it arrives; a payment records the US dollars that actually left the bank, and the difference from the costed amount is an exchange gain or loss. A day with no rate uses the latest one before it.
- **Average cost** on receipt: (units on hand × average + units accepted × landed cost) ÷ (on hand + accepted); landed cost = unit price at the receipt rate + freight, duty and fees spread by line value. If on-hand is zero or below, the new average is the landed cost.
- **Landed cost adjustments**: freight or duty added after goods arrived (Owner or Accountant, within 60 days, Settings) splits by units still in stock (into average cost) and units sold (straight to cost of goods, shown in the profit report).
- **Three-way match**: a bill is checked against the order and what arrived; quantities billed above received or ordered, items not on the order, and prices more than 1% (Settings) off the order are flagged. A flagged bill can't be paid until the Owner or Accountant accepts the difference with a note.
- **Purchase order rules**: nobody approves their own order except the Owner (Han owns the business and may buy alone; confirm); the person who drafted an order can't receive it. Manager approval limit is Settings › "Manager purchase approval limit".
- **Transfers between locations**: units marked damaged on arrival go to damaged stock at the destination; units "not coming" go back to available at the origin.
- **Customer accounts**: a credit limit of 0 means no limit (terms only). Accounts go on hold when an invoice is more than 30 days overdue (Settings) or the balance passes the limit; the Owner or Accountant can release a hold for 7 days (Settings). Who raises customer invoices, credit notes and payments isn't in the spec's tables: `invoice.create` is given to Owner, Manager and Accountant (confirm).
- **Export controls**: the accounting journal export needs `data.export` (Owner; Accountant up to the row limit in Settings, above it with an approved request, used once). Every export is logged. Report CSVs stay with report.view as in M4.
- **Returns to supplier** without a purchase receipt, and customer returns joining the exception digest, come with M6 returns.
- **Portal and orders (M6), confirm with Han**:
  - New permissions: `order.manage` (cancel and manage portal orders) for Owner, Manager and Sales staff; `tender.manage` for Owner, Manager and Sales staff; `shipment.manage` for Owner, Manager, Sales staff and Logistics. Logistics also sees the Sales list, to reach orders from their dockets.
  - Individuals sign in with a code sent to their email (3 codes per address and 10 per IP in 10 minutes, 5 tries per code); business, reseller and school users with email and password, after Han's team approves the application. Customer sessions use their own cookie, separate from staff.
  - Prices: school item price, then the account's price list (quantity breaks), then retail. Back orders are accepted and set aside automatically when stock is received.
  - Deposits come from an ordered rule list (Pickup and delivery settings); none are set by default. Changing a deposit needs `deposit.change`; roles that need approval get one for an exact amount.
  - Returns within 14 days (Settings); personalised items only if faulty; refunds to the original payment, store credit or a credit note for accounts on terms.
  - Ready pickups are held 7 days (Settings). Pickup slots are made from the Pickup and delivery page.
  - Codes and messages go out through Resend once `RESEND_API_KEY` is set; until then they are only logged. In development the sign-in code is shown on screen.
  - There are no file uploads yet: artwork, proofs, tender and shipment documents are links typed in. Message attachments show their media id only.
- **Test accounts** (one per role, `@mrloriku.test`) and their passwords and PINs are in `scripts/seed.ts`, development and staging only; the seed refuses them when `NODE_ENV=production`. They have two-factor pre-enrolled; `npm run dev:totp` prints current codes. Never create them on the VPS's production database.

- M7, to confirm with Han:
  - New permission `accounting.sync` (Owner and Accountant) for sending journals to Xero; connecting or disconnecting Xero is `settings.manage` (Owner).
  - Insights is shown to staff who can open both the product and the profit reports (Owner, Manager as seeded).
  - Xero manual journals are in the organisation's base currency, so Xero must be set up in USD; original currencies stay in the CSV export only. The account codes in Settings must exist in Xero.
  - The Xero scopes default to `accounting.transactions accounting.settings.read` (plus sign-in and `offline_access`); if the app made at developer.xero.com is given Xero's newer granular scopes, set XERO_SCOPES.
  - Entries are sent from the first of last month (never before "First day to send") to yesterday; a changed entry replaces its journal in Xero. An entry whose amounts become zero is marked failed with a note to void it in Xero by hand.
  - Reorder defaults: 90 days of sales, 7 safety days, 30 days of cover; lead time from the preferred supplier item, then the supplier, then 14 days; at least 14 days counted for a newly stocked item.

## Done

- 2026-11-01 M0: audited the stack, database (tables, columns, keys, indexes, exact row counts), frontend data flow and entity mapping; listed 17 conflicts and risks; wrote the migration plan with the database decision. No code or schema changes.

- 2026-11-01 B0.2: moved the catalogue database from MariaDB to PostgreSQL 17 (local, Homebrew). Drizzle schema converted to `pg-core` (jsonb, timestamptz, numeric); migration `0000_init` regenerated for PostgreSQL; catalogue re-imported with matching counts (2,356 products, 47,546 variants, 14,429 images, 4,564 options, 305 collections, 22,558 collection links); site verified loading from PostgreSQL (home, collection, product, search, favorites, content page, `/api/products` all 200). `mysql2` removed; added `.env.example`. The MariaDB database `mrloriku` is untouched and its address is kept, commented out, in `.env.local` until this move is confirmed.

- 2026-11-01 B0.3/B0.4 locally: staging database `mrloriku_staging` (migrated and imported; `STAGING_DATABASE_URL` in `.env.local`); `scripts/db-backup.sh` (`npm run db:backup`) with backup, restore and list, round trip tested on staging (deleted 22,558 rows, restored all); `npm run check` runs type check, lint, `drizzle-kit check` and a production build into `.next-check`; production build run locally on port 3002 and 17 routes smoke-tested (200s, 404 for a missing page, 422 for an invalid contact form), catalogue loaded from PostgreSQL.

- 2026-11-01 M1 Foundation, locally:
  - Tables: organisations, locations, settings, currencies, exchange rates, number sequences, staff, roles, role permissions, staff roles (per location), sessions, devices, sign-in attempts, audit events, outbox, idempotency keys. Every table carries `organisation_id` with row-level security; the site connects as `mrloriku_app`, which can't bypass it. Migrations 0001–0003 with tested down paths (round trip run on staging again after M1: 22 → 6 → 22 tables, catalogue intact).
  - Permission matrix as data (`lib/permissions/matrix.ts`, 48 permissions × 6 roles, 136 grants), `requirePermission()` on every back-office action, menus filtered with `can()`.
  - Audit log: append-only (trigger + grants), written in the same transaction as the change; secrets redacted.
  - Numbering (`lib/numbering`): every series in the spec; gap-free yearly invoices, credit notes and receipts.
  - Outbox and worker (`npm run worker`): `FOR UPDATE SKIP LOCKED`, exponential backoff, dead after max attempts.
  - Idempotency helper for writes that tills and retries may repeat.
  - Staff sign-in: email + password, mandatory two-factor with QR enrollment, sessions, till PIN check, lockout, sign-in/out and failures audited. Offboarding ends sessions and clears PIN and two-factor.
  - Back office at `/admin`: dashboard, staff (add, roles per location, reset password/PIN/two-factor, deactivate), roles matrix, devices (register, revoke), settings, audit log. Own layout and CSS; Tetun/English switch.
  - Security headers on every response; strict CSP, `DENY` framing and `no-store` on the back office.
  - Tests (`npm test`, against staging): 320, including every role × permission from the matrix and from the seeded database, audit rows for controlled actions, 40 concurrent invoice numbers gap-free, rollback returns a number, idempotent replay (also concurrent), outbox rollback/retry/dead/no double claim, sign-in, enrollment, lockout, deactivation, PIN. `npm run check` now runs them too.

- 2026-11-01 M2 Catalogue and inventory, locally:
  - Catalogue: category tree (90, three levels, codes and paths, expiry-required and not-stocked flags), 10 attributes linked to categories, product category, variant barcode and cents prices, collection kind/rules. Moves between categories are audited; barcodes unique.
  - Inventory: stock items (one per variant, cost lives here), stock levels per location with versions, lots with expiry, lot levels, append-only ledger, stock counts. Migration 0004 with a tested down path (staging round trip 33 → 22 → 33 tables).
  - The ledger rule is enforced by the database: ledger rows compute their own running balance, can't be edited or deleted, and any stock or lot level that doesn't equal the ledger at commit rolls the transaction back.
  - One service writes stock (`modules/inventory/service.ts`): version check, idempotency key, lot required, no negative stock outside an allowed till sale; adjustments (correction, shrinkage, damaged, hold, release, write-off) with notes; counts with submit → approve by a different person → one ledger group of differences.
  - Back office: Products (search, filter, "needs a category", bulk move), product page (category, barcodes, stock), Categories (tree with roll-up counts, attributes), Stock (per location, all states), stock item page (lots with expiry, history, change stock), Stock counts, Stock history with filters and CSV export (audited, `data.export`, Accountant row limit), barcode and lot labels.
  - Tests: 347 in all; the new inventory tests cover levels = ledger after 120 random movements and 20 concurrent ones, the database rejecting a level without ledger rows and a faked balance, append-only ledger, version conflicts, idempotent replay, no negative stock, who may adjust, expiry-required lots, the count flow, no self-approval, locked submitted counts.

- 2026-11-01 M3 Till and approvals, locally:
  - Till at `/till` (installable web app with its own layout): device setup with the key from Devices, PIN unlock (online, or offline against cached copies), cash session with counted float, search or scan, quantities, price changes, custom items, cart discount, park and resume, customer name and phone, split tenders with change, part payment, receipt, cash in and out, blind close, recent sales and voids, training mode, idle lock, sync status and "need attention" list.
  - Offline-first: catalogue (with prices and stock), staff and the operation queue live in IndexedDB, encrypted with a key that never leaves the device; operations sync in order every few seconds and each is applied once.
  - Server (`modules/sales`, `modules/approvals`): sales with lines, payments, cost at sale and earliest-expiry lot picking posted to the stock ledger; cash sessions with expected cash and discrepancy alerts; approval requests (single-use, tied to the cart and amount, 30-minute expiry, end-of-shift expiry, approve with a lower amount, approve on the till with a Manager PIN online or offline, no self-approval); notifications; the worker expires approvals and escalates unanswered ones to the Owner after 10 minutes (in-app and WhatsApp via the outbox).
  - Back office: Approvals (inbox with counts in the menu, decide, requester history), Notifications, Sales (search by number with or without prefix, flags), sale detail, Cash sessions; Devices shows till codes.
  - Migration 0005 with down path (staging round trip 41 → 33 → 41 tables).
  - Tests: 366 in all. M3 acceptance: a 24-hour offline simulation (two shifts, 120 sales, split tenders, Manager PIN approvals, cash in, closes) synced in overlapping chunks and again in full: no duplicates, stock and cash exact. Approval rules: refused without approval, approve-with-changes amount, wrong cart, single use, expiry, offline approver must be a Manager, cash-out offline refused, Cashier void refused, Manager void restocks and refunds, training touches nothing, escalation.
  - Checked in the browser: registered a till, connected it, Cashier PIN, opened a $100 float, sold two polos with a $2 discount approved on the till by the Manager's PIN, cash with $1.60 change; sale, approval, session and stock all correct on the server.

- 2026-11-01 M4 Finance basics and reporting, locally:
  - Bank transfer matching (import CSV, automatic and manual matching, set aside with a note, mark received with a reference, duplicate lines ignored, customer notified via the outbox).
  - Period lock enforced by database triggers on orders, payments, cash movements, cash sessions and the stock ledger; Closing months screen.
  - Reports: daily sales with gross profit, payments by tender, sales by product, stock on hand and value at average cost by category, end of day; all export to CSV (logged).
  - Role dashboards: Today (Owner, Manager), My shift (Cashier, Sales Staff), Stock (Logistics, Manager, Owner), Finance (Accountant, Owner), System (Owner).
  - Dashboard top (Nov 2026): for the Owner and Manager a dark sales panel (today, against the same weekday last week at this hour, 14-day bars) beside a "Needs attention" list gathering every red card; section headings with icons, sentence case.
  - Daily jobs in the worker: end-of-day summary, expiring-lot and unmatched-transfer alerts, each once a day.
  - Migration 0006 with down path (staging round trip 45 → 41 → 45 tables, sales kept).
  - Tests: 376 in all. M4 acceptance: the database refuses payments, ledger rows and date moves into a closed month; a late till sale posts today; only Owner/Accountant close and only the Owner reopens; stock report units equal the ledger per location and overall; sales report totals equal the sales made and the order rows; tenders equal payments taken; bank matching by number and amount, once; daily summary once; offboarding withdraws requests.

- 2026-11-01 M5 Purchasing, accounts and reporting, locally:
  - Purchasing (`modules/purchasing`): suppliers (codes by country, currency, terms, lead time) and the items they supply (case pack, minimum, preferred); purchase orders in any enabled currency with draft → approval (limit for Managers) → sent → receive; freight, duty and fees; receiving with accept, reject (with reason) and cancel, over-receipt flagged, idempotent; average cost updated per receipt; landed cost adjustments.
  - Payables: supplier bills with the three-way match, accepting differences, voiding; payments in the supplier's currency with the US dollars paid and the exchange gain or loss; supplier credit notes and applying them; returns to supplier (on hold → sent → credited); aged payables and purchases by supplier.
  - Transfers between locations (draft, set aside, shipped, received with damaged and not-coming) and replenishment (min and max per item and location; suggestions move stock first, warehouses first, then order rounded to case pack and minimum; draft them in one go).
  - Customer accounts (`modules/customers`): businesses and resellers with terms and credit limits, invoices (gap-free numbers, lot numbers on lines), credit notes, payments applied oldest first, statements, aged receivables, credit hold checked daily and on every invoice.
  - Reporting: sales summary table refreshed every 15 minutes and rebuilt nightly; profit by category (with landed adjustments for sold units); daily exception digest to the Owner and Manager (large discounts per person, voids, cash differences, sales outside opening hours).
  - Accounting export: balanced journal in USD (till takings, cost of goods, goods received, landed adjustments, returns, supplier bills and payments with exchange differences, customer invoices, credit notes and receipts) mapped to the account codes in Settings, as CSV, with export controls.
  - Back office: Purchasing (purchase orders, suppliers, supplier bills, returns to supplier), Inventory (transfers, replenishment), Finance (accounts, exchange rates, accounting export), four new reports, and dashboard cards (to receive, overdue invoices and holds, bills due and not matching).
  - Migration 0007 with down path (staging round trip 69 → 45 → 69 tables); main database backed up and migrated.
  - Tests: 398 in all. M5 acceptance: average cost on receipt and with on-hand at zero, rate fixed at approval and receipt costed at the receipt rate, exchange gain and loss on full and part payments, three-way match flags over-billing, price differences and items not on the order, plus over-receipt, idempotent receipt, drafter and limit rules, landed adjustment split, transfers, replenishment, returns, credit hold, statements, journal entries all balance, summaries equal raw sales.
  - Checked in the browser at 1280 and 390: supplier, linked item, AUD rate, purchase order with freight sent for approval, approved (estimate fixed at the day's rate) and sent; drafter blocked from receiving; every new page renders.

- 2026-11-01 M6 Portal and orders, locally:
  - Customer portal (`modules/portal`): sign-in by WhatsApp code or password, business and reseller applications approved in Accounts, buyer admins with team members and approval limits, school join codes, saved addresses, data download and account deletion.
  - Orders (`modules/orders`): pricing by school, price list and quantity break; promotions (percent, fixed, buy X get Y, bundle; codes, limits, channels); checkout with stock set aside, back orders and special orders, deposits, pickup slots and delivery zones; buyer and credit-hold approval; pickup with a code; quotes with versions and a customer link that turns them into orders; returns and exchanges with store credit; delivery dockets with offline proof of delivery and invoicing per order or per docket; customisation jobs with proofs and per-item names.
  - Tenders and shipments (`modules/tenders`): document checklist and library with expiry warnings, contract milestones, shipments with stages and daily alerts. (The WhatsApp inbox built here was removed on 1 Nov 2026.)
  - Storefront: checkout wired to the backend, account pages, guest order link, school shop with names, quote and proof pages. Back office: Quotes, Deliveries (with print and an offline signing page for drivers), Customer returns, Customisation, WhatsApp inbox, Promotions, Tenders, Shipments, Schools, Price lists, Pickup and delivery settings, and portal actions on the sale page.
  - Migration 0008 with down path (staging round trip 100 → 69 → 100 tables); main database backed up and migrated.
  - Tests: 440 in all. M6 acceptance: checkout end to end, quote to order, school order with names, docket signed offline and synced once; plus back orders, promotions, buyer approval, returns, sign-in limits, webhook signature and replay, tender alerts, pickup slots in Dili time and deposit rules.
  - Checked in the browser at 1280 and 390: delivery zone and 192 pickup slots made; guest checkout with delivery placed an order and showed the bank transfer details; stock received set the back order aside; docket drafted, dispatched, printed, and signed on a phone with the network cut, then sent when it came back; every new page renders without sideways scrolling.

- 2026-11-01 M7 Connectors, reorder suggestions and insights, locally:
  - Reorder suggestions (`modules/purchasing/reorder.ts`, Inventory → Reorder suggestions): minimum and maximum per item and location from units sold, supplier lead time, safety days and case pack; recalculated nightly by the worker and on demand; accept (optionally edited) writes the stock rule replenishment tops up to; dismissed ones return only when their numbers change; Logistics and Managers are notified of new ones.
  - Xero connector (`modules/finance/xero.ts`, `connectors.ts`, Finance → Xero sync): OAuth sign-in with a state cookie, tokens encrypted with APP_SECRET and refreshed (rotating refresh token kept); each CSV journal entry queued through the outbox when new or changed and sent as a manual journal by the worker; every attempt in `connector_sync_log`; outages and rate limits retried with backoff, rejections held for "Retry failed"; nightly automatic send optional. Env vars in `.env.example`.
  - Insights (`modules/reporting/insights.ts`, Reports → Insights): six figures against the previous period, net sales per day or week (server-drawn SVG, tooltip per bar, table view), channels, best sellers with margin, sell-through and days of cover by category, slow movers.
  - Migration 0009 with down path (applied, rolled back and reapplied on staging); main database backed up and migrated; staging and main re-seeded for the new permission.
  - Tests: 459 in all. M7 acceptance: connector syncs logged and retried (send, unchanged skipped, changed resent in place, 503 retried, 400 held then retried, token refresh), plus reorder arithmetic, dismiss and accept, and insights figures against known sales.
  - Checked in the browser: reorder page (2 suggestions from local sales), Xero sync page without credentials, Insights at 1280 and 375 with no sideways scrolling, chart rendered with sample data.

- 2026-11-01 Role simulation and fixes (`ROLE-SIMULATION.md`): all six test roles opened every back-office page and ran a quote, a count, an approval and a return; 25 findings, fixed in six commits:
  - Till sales can be returned: lines saved as handed over; migration 0010 backfills existing till lines (down path tested on staging; both local databases backed up first). **Production: ask Han before running 0010.**
  - Page access in one file (`app/(admin)/admin/(app)/access.ts`) used by pages and the sidebar: supplier bills and customer accounts no longer open to Cashier, Logistics or Sales Staff through any report scope; counts, transfers, replenishment, reorder and roles go to the roles that act on them. Re-crawl: no page in a role's sidebar says "Not available", none it can open is missing, no links into pages it can't open.
  - One item search (`modules/catalogue/search.ts`): every word must match, size words match the size exactly, sizes sort XS→5XL, 24 results with a "narrow it" hint.
  - Counts and purchase orders waiting are on Approvals and its badge; counts notify approvers and the counter.
  - Wording and format: dates as "15 Nov 2026", phones as +670 7723 4567, capitalised status pills, plurals, role-specific dashboard text, Xero page lists the account codes.
  - Left as is: document number padding follows the brief's table (5 digits for ORD/QT/RET/APR, 4 for PO/TR/CNT/TND, 6 for till sales).
  - **Confirm with Han:** the catalogue's SKUs come from Shopify, one per product (47,546 variants, 12,858 SKUs, no barcodes); the brief's SKU format is per variant ({category}-{subcategory}-{style}-{colour}-{size}). Generating SKUs and printing barcodes needs categories first (1,351 products have none).

- 2026-11-01 WhatsApp removed, and SMS isn't used either (Han's call): the back-office inbox, its webhook (`/api/whatsapp`), `modules/messaging`, the inbox permissions, the chat retention setting and the WhatsApp env vars are gone. Customer messages go by email (`email.send`, same templates): order received, approved or declined, back order arrived, payment received, ready with the pickup code, dispatched, delivered, cancelled, quote and proof links, returns; the Owner's approval escalation too. Checkout now asks for an email; quotes have a customer email for the link (falling back to the account's); the accept form asks for one. Individuals sign in with a 6-digit code sent to their email instead of their phone. Orders a staff member places for a customer use channel `staff`. The storefront's "WhatsApp us" click-to-chat links stay.
  - Migration 0011: drops `conversations`, `messages` and `webhook_events` (nothing else used it); replaces `whatsapp_opt_in` with `email_opt_in`, off for everyone (WhatsApp consent isn't email consent; the consent records are kept); keys `otp_codes` by email (open codes dropped); adds `quotes.customer_email`; marks unsent WhatsApp messages dead; renames the order and promotion channel. Down path recreates the empty tables and restores the WhatsApp opt-in from the consent records; tested on staging (up, down, up), then dev, both backed up first. **Production: ask Han before running 0011, after a backup; what the inbox held is dropped, and orders without an email get no messages.**
  - Tests: 458 (three webhook tests removed; sign-in tests use email; the quote test checks the link is emailed to the quote's address).

- 2026-11-02 Email through Resend: 22 templates (sign-in code, password reset, account decision, every order, quote, proof, return and invoice message, purchase orders to suppliers with their lines, the Owner's approval escalation and end-of-day summary), one plain layout in HTML and text, links absolute from `SITE_URL`, order emails link to the customer's signed order page. 'owner' means every active Owner. A refused send throws, so the outbox retries with backoff. New env vars in `.env.example`: `SITE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, optional `EMAIL_REPLY_TO`.
  - Fixed: `npm run worker` failed at start (`server-only` outside Next); it now runs with `--conditions=react-server`.
  - Tests: 464 (6 email tests: every template renders, escaping, the Resend request and idempotency key, Owner recipients, a refused send throws, no key logs). Checked a rendered email at 375 and 1280.

- 2026-11-03 Role simulation fixes (ROLE-SIMULATION.md lists the 31 issues and what was done with each). Money: a voided sale can't be returned and a returned sale can't be voided; return refunds and exchange top-ups land in the cash session; the journal reverses voids and returns, posts orders on account once and exchanges to receivables; quote discounts reach the order lines; delivery-exception returns refund the right amount (nothing for orders on account). Permissions: report exports go through `data.export` (the Accountant's row limit becomes an approval request), costs need `cost.view`, contact details follow `customer.view_contact`, Sales Staff quote discounts need approval, two limited grants merge. Flows: Logistics stock changes and Cashier/Sales Staff till voids become approval requests, the Cashier can complete returns, approvals carry the amount and the shift, only roles holding a permission outright decide its requests, the Manager's PO limit applies to what counts as theirs, links show only where they open. Smaller: closed categories refused, future credit-note dates refused, supplier credits checked against currency and value, own-shift reports, Accounting under Finance, dashboard warns about cash sessions left open from an earlier day, role names in the staff language, cash session numbers padded (CS-T2-261103-01).
  - Migration 0012 drops `inbox.view_all` and `inbox.reply`; down path restores them; tested on staging (up, down, up) and applied to dev, both backed up first. **Production: ask Han before running 0012, after a backup.**
  - Left: most page text is still hard-coded English (moving it through `t()` is its own job); `product.price.edit` and `customer.export` stay in the matrix for screens the brief describes but that aren't built; replenishment checks permissions before it starts instead of running in one transaction (`withOrg` doesn't nest).
  - Tests: 471. Every back-office page loaded as each of the six roles (373 loads): no errors, no links that lead to "Not available". Dashboard, approvals, staff and roles checked in the browser at 1280 and 375 with no sideways scrolling.

- 2026-11-03 Back office and till in Tetun. Page text goes through `tr('English text')` (`lib/i18n/tr.ts`; `staffTr()` on the server); the Tetun is in `lib/i18n/tet/`, one file per area, house terms in its README. Action results, service errors and stored notifications arrive as finished English and are translated where they are shown (`tr.msg`, which matches entries with {placeholders}), so URLs and the database stay language-neutral. Dates use Tetun month names and 24-hour time; tab titles translate; the till uses the signed-in cashier's language and Tetun before sign-in. `tests/i18n.test.ts` fails on any `tr()` text without Tetun, a placeholder mismatch, or one English text given two different Tetun.
  - About 3,000 entries. **They are drafts: a Tetun speaker should read them before launch**, especially trade terms (landed cost, case pack, bill of lading, bid security, float, deposit, proof, back order). Devices are "Ekipamentu" as in the menu; the glossary has "dispositivu".
  - Left in English on purpose: data (product, category, customer names), document numbers and codes, CSV exports, emails, the printed receipt and delivery docket (customer documents), the school join-code message staff send to parents, permission keys on Roles, audit codes, and the sign-in pages' tab titles.
  - Also fixed: the tender, shipment and customisation pages scrolled sideways on a phone (a grid column grew to its table); the payment-types setting is now called "Payment methods".
  - Checked: tsc, lint, 475 tests, build; every page loads for all six roles in English and in Tetun (no errors, no dead links); key pages checked in Tetun at 1280 and 375.

- 2026-11-04 Promo banner at the top of the home page (`ml-promo-hero`): text only for now, rotating through a sale, stock coming soon, new arrivals, a featured range and bulk orders. Each slide is a block in `content/theme/templates/index.json` (tab, tone, title, text, figure, button, link); tones are sale red, ink, light grey and brand orange. It slides sideways to the next offer every 7 seconds, shown by the active tab's bar; it holds on hover, keyboard focus and a hidden tab, has a pause button, takes arrow keys and swipes, and doesn't move for reduced motion. The big figure (−30%, Dec, New…) is hidden on phones.
  - Placeholder copy: the 30% sale, the December school stock and the slide links need Han's real offers before launch. Images can be added later as a background per slide.
  - Checked at 1280 and 390: no sideways scrolling, targets at least 44 px, tabs keep their names for screen readers on phones.

- 2026-11-04 Back office fills the window: the 1320 px cap on page content is gone, dashboard card rows stretch to the full width (auto-fit), and on phones an odd last card spans the row. A dev server started without --turbopack (plain `next dev`, webpack) now builds into `.next-webpack`, so it no longer breaks a turbopack server running beside it. Run the site with `npm run dev -- -p 3104` (the preview config uses 3104).

- 2026-11-04 Storefront on phones: one 20px gutter on every page (the theme's product, cart and search pages used 16px, the home sections 20px); collection and search grids no longer run edge to edge; the product page's save (heart) button is a 48px circle beside Add to cart instead of a full-width oval. Checked 10 pages at 390 (no sideways scrolling, content starts at 20px) and the product page at 1280.

- 2026-11-06 PDFs of purchase orders, quotes, pro forma invoices and invoices (`modules/documents`, @react-pdf/renderer 4.9, server-side, A4, Poppins with the logo). Buttons: "Download PDF" on a purchase order, "Quote PDF" and "Pro forma invoice PDF" on a quote, and a PDF link beside each invoice on an account page. Same permissions as the pages; a role that can't see costs gets the purchase order without prices. The PDF opens in the browser; saving names it after the document (`invoice_INV-2026-00042.pdf`). Printing changes nothing.
  - Pro forma invoices are made from a quote and carry its number (QT-26-00012 → PI-26-00012); they are not a numbered series and say they aren't a tax invoice. Invoices show what's been paid and what's left, lot numbers on lines, and the bank details with the invoice number as the reference.
  - Layout follows the Shopify Order Printer templates (Quote, Invoice, Purchase order): title and number top left, logo top right, three party columns, grey summary strip, items table, totals with the note and reference beside them, page number bottom right. Quotes and invoices group sizes of one product and colour under one row (size words or a leading digit = size), with customisation lines (a service, or a product type with CUSTOM / EMBROID / DTF) tagged under the product above. Quotes and purchase orders show product photos (Shopify CDN, JPEG thumbnails; grey box if one doesn't load in 4 s). The pro forma uses the invoice layout. Invoices and pro formas end with the payment block (bank, contact, bank charges) at the foot of the last page.
  - Business details come from Settings › "PDFs: …" and "Invoices: …". Phone and email are the templates' (3310210 / +670 78370671, info@branditall.online). Tax ID and bank account are the templates' (Branditall Lda., BNCTL), as Han decided on 2026-11-06.
  - One structure for all four (same day, later): header (number, date, the document's own dates), three party columns (who it's for · their contact · ship to), strip (line items · total units · payment terms · amount), items table with photos and size grouping, totals with note and reference, footer with our contact bottom right. Differences are only what each document needs: the purchase order adds a Supplier SKU column, a delivery instruction and can hide prices; invoices and pro formas add Paid / Amount due and the payment block; quotes and pro formas show Valid until, invoices Due date.
  - react-pdf quirks: lineHeight is multiplied by the fontSize in the *same* style (else 18), and render-prop text (page numbers) disappears when the Page itself sets lineHeight, so text settings sit on a wrapper View.
  - Documents are in English (customer documents, as with dockets and receipts). Long documents repeat the table heading on every page.
  - `serverExternalPackages: ['@react-pdf/renderer']` in next.config (it breaks when bundled); the fonts are WOFF 1 copies in `modules/documents/fonts` because react-pdf can't read WOFF2. Also: lint now skips `.next-webpack`.
  - Template match (same day): tsc, lint, 481 tests (grouping test added), build; pages rendered and compared with the templates.
  - Checked: tsc, lint, 480 tests (5 new in `tests/documents.test.ts`, including a 70-line document over several pages), build; all four documents from the dev data at 200; buttons at 1280 and 375.
- **Storefront product cards all the same (2026-11-11).** Every card has the same lines in the same places: vendor, SKU, price, colour dots, size chips, stock (In stock / Back order / Sold out). A missing vendor or SKU keeps its line, blank; dots, chips and price are one line each, so a long size list shows as many chips as fit plus "+n" instead of wrapping. A product with no photo shows its name centred in the grey box, clear of the heart. On a narrow card (phone) the "Save %" pill drops; the struck-through price still shows the sale. Checked: tsc, lint, tests, build; every card's price, chips and stock line at the same height at 1280 and 390.
- **Filter drawer opens from the left (2026-11-11).** On phone and tablet the Filter drawer slides in from the left and closes to the left (the side the filters sit on at desktop); the cart drawer still opens from the right. Scoped to `#filters-drawer` in `theme-inline.css`. Checked: tsc, lint, 481 tests, build; open and close at 390.
- **Site icon (2026-11-11).** The browser-tab icon was still the Next.js default. Now the orange "ML" speech bubble from the header (`public/shop-images/ml-logo-white-letters.png`): `app/favicon.ico` (16, 32, 48), `app/icon.png` (512, transparent) and `app/apple-icon.png` (180, on white for iOS home screens). Next adds the links on every page, shop and back office. Checked: tsc, lint, 481 tests, build; all three served with the right type.
- **"On sale" naming (2026-11-11).** The sale collection (`/collections/fast-sale`, "Fast sale" in the catalogue) shows as "On sale" everywhere on the shop: page and tab title, breadcrumb, and the menu link that said "Clearance". Done with a display-name map in `lib/catalog.ts` (`TITLES`), so the handle and old links stay. Checked: tsc, lint, 481 tests, build; page text has no "Fast sale" or "Clearance".
- **Same for New arrivals and Bestsellers (same day).** `newest-products` shows as "New arrivals" and `best-selling-products` as "Bestsellers", matching the home-page sections and the menu.
- **Other page names (same day).** Same map: PPE (`safety-equipments`), Workwear shirts (`workwear-shirt`), Work pants (`workwear-pants-mens`), Jackets and hoodies, Hi-vis clothing, Respiratory protection (`mask`), Corporate uniforms (`business-corporate`). Kept: "First aid kits" (`mediq`), which both "Workplace safety" and "First aid" link to — a Workplace safety page of its own would need its own collection.
- **Price filter (same day).** Dropped the "The highest price is $…" line under the price range; the max field's placeholder already shows it.
- **Product type filter cleaned up (2026-11-11).** The catalogue's product_type had 160 values for 2,356 products (Tees / T-Shirts / Tees & T-Tops, Hoodie / Hoodies, 24 pasted keyword lists, vague ones like Clothes or Personal Protection - PPE, 73 blanks). The shop now shows 42 types instead (`lib/product-types.ts`): the old type when it is specific, the title when the old type is vague, blank or a keyword list, and the title when it names something more specific ("Chef Jacket" filed under Jackets → Chef wear, "Work Boots" under Shoes → Boots). Applied when the catalogue loads in `lib/catalog.ts`; the database is not changed. Old filter links (`?filter.p.product_type=Tees`) are mapped to the new type. The filter lists types most-used first; the first 10 show, the rest behind Show more. 15 products land in Other (embroidery services, a test product, political flags, a catalogue, a few with no clue in title or type); they should be given a type or unpublished. Full mapping per product: `exports/product-types-review.tsv` (not committed). Next, with Han's go-ahead and a backup: write these types into the database with `catalogue:apply` so the back office matches. Checked: tsc, lint, 487 tests (6 new in `tests/product-types.test.ts`), build; filter at 1280 and 390.
- **Colour and size filters cleaned up (same day).** `lib/product-options.ts`. Colour: 565 names grouped into 15 families by the main colour of a two-tone (Navy, Dark Navy, Midnight Navy, NAVY → Navy; Orange/Navy → Orange; Coyote → Brown; MultiCam → Camo; patterns and made-up names like "Bosun" → Other), listed most-used first. Size was not a filter; now three, in size-chart order and always as pills (20 before Show more): **Size** (XXS–10XL, One size, dress and kids' sizes 0–26; XXL → 2XL, Small → S, OSFA / FRE / Fit for All → One size, "04-Jun" → 4-6), **Waist** (pants, jeans, shorts and overalls numbered 28 and up, fittings dropped: 97R / 97S → 97) and **Shoe size** (boots and shoes, halves kept, 7.5-W → 7.5). Collar and chest numbers on shirts and blazers, and logo, sticker and pack "sizes", are not in the filters. Size chips on product cards use the same labels, each once. Old links with exact values (`color=Dark Navy`, `size=XXL`) map to the new ones. Variant data is not changed (product pages and cart still show the variant's own value). "Argile" (a boot with no type, in Other) shows garment sizes on Safety boots until it gets a type. Checked: tsc, lint, 492 tests (5 new in `tests/product-options.test.ts`), build; filters at 390 and desktop, no pill overflow.

## How to run locally

```bash
brew services start postgresql@17     # database (starts automatically after the first time)
npm run dev -- -p 3103                # site on http://localhost:3103
npm run check                         # everything CI will run
npm run db:seed -- test-staff         # roles, matrix, settings and one test account per role (dev only)
npm run dev:totp                      # current two-factor codes for the test accounts
npm run db:seed-demo                  # ~60 days of demo trading on the dev database (refuses production and remote hosts)
npm run worker                        # sends outbox messages (add "-- once" to run one batch)
npm test                              # tests, against the staging database
npm run db:backup                     # back up the main database (add "staging" via scripts/db-backup.sh backup staging)
```

Back office: http://localhost:3103/admin (sign in with a test account from `scripts/seed.ts`).

## Next

0. Han reviews and approves M1–M7 (and the "confirm" points under Assumptions, including the M6 and M7 permissions). M7 is the last phase in the brief's build order.
0c. Catalogue clean-up (3 Nov 2026): naming and category convention in `CATALOGUE.md`, rules in `modules/catalogue/naming.ts`, applied by `npm run catalogue:apply` (one transaction, every old value in the audit log, `--undo <batch>` puts it back and keeps later staff edits; `--dry-run` lists changes). Tested on staging (apply, undo restores products, categories and stock-tracking flags exactly, apply) and applied to dev: 18 categories added (Footwear, Tactical and duty, …), PPE › Foot closed, 2,122 of 2,356 products changed (a second run changes nothing), every product has a category, the 3 non-products archived. **Not run on production: needs Han's go-ahead and `npm run db:backup` first.** Left: 20 groups of same-brand products with identical titles (true duplicates in the Shopify export: merge or delete), 8 products whose brand is a shop, new categories have English Tetun names, storefront menus still come from data/ (Footwear isn't in them yet), and `npm run db:import` would undo all of this. Then: Tetun titles, products that are one item in several colours merged as variants, per-variant SKUs and barcodes.
0d. Demo data (4 Nov 2026): `npm run db:seed-demo` fills the dev database through the module services, so stock, ledger, approvals and audit agree: opening stock for 160 items, 6 suppliers and 10 purchase orders in every state (with bills and payments), about 650 till sales over 60 days on DIL-01-T1 (a cash session a day, a few short counts, today's session left open), 8 school, business and reseller accounts with invoices and payments, 24 web orders (collected, ready, delivered, one cancelled), quotes (draft, sent, converted), 3 promotions, 3 tenders, a sea shipment, a return and a stock count waiting for approval. Each section checks for its own rows first, so a re-run only fills gaps and refreshes the daily sales figures. Web orders and the converted quote are backdated with an update (the services stamp them now). Gaps: no customisation jobs, no account on credit hold (the reseller's invoices hit its credit limit), and only one return (open). Never run against staging or production.
0b. M7 follow-ups: create the Xero app (developer.xero.com), set the XERO_* variables and connect from Finance → Xero sync once Xero is chosen; check the account codes match Xero's chart.
0a. M6 follow-ups: set up Resend on the server (account, mrloriku.com verified with its SPF and DKIM records, `RESEND_API_KEY`, `EMAIL_FROM`, `SITE_URL`) and send a test of each email; Tetun versions of the emails; add file uploads (artwork, proofs, documents, message media); a customer accounts page in the back office; copy purchase order lines into a new shipment.
1. Decide the Shopify export route (decision 4) and create the GitHub repository.
2. Push `feature/m0-baseline` and open the pull request (B0.1).
3. Later, when the VPS and GitHub exist: PostgreSQL 17 and Node on the VPS, staging and production databases, nightly backups and WAL archiving (B0.3); GitHub CI running `npm run check` (B0.4).
4. After the move is confirmed: drop the old MariaDB database (separate approval).

## Storefront: Style filter removed (2026-11-11)
- The Style option filter is gone from collection and search pages; its values overlapped Product type and Size.
- Old links with `filter.v.option.style=…` are ignored (the page shows the unfiltered list) instead of filtering by a hidden facet.
- Only option params for Color, Size, Waist and Shoe size are read from the URL. Product data is unchanged.

## Storefront: $0 prices show "Price on request" (2026-11-11)
- 272 products (mostly Biz Collection and Biz Care) have $0.00 on every variant; 248 were buyable at $0.
- A $0 variant price now means "price not set" (`lib/format.ts` `hasPrice` / `priceText`):
  - cards, home rails, deals, search dropdown and favourites show "Price on request"; partly priced products show their lowest real price;
  - the product page shows "Price on request" and a "Request a quote" link (to /pages/request-for-quote) instead of quantity and Add to cart, in the sticky bar too;
  - the cart won't add a $0 line, and checkout (`modules/orders/pricing.ts`) refuses a $0 retail price ("…has no price yet"); school and price-list prices still apply;
  - price filters leave these products out, and price sorting puts them last both ways.
- Data unchanged: setting real prices in Shopify / the database removes the label on the next load.
- Not checked: a live checkout with a $0 line (the guard is a one-line check in priceLines).

## Promo popup: plain close button (2026-11-11)
- The close × has no background circle any more: a bare 20px × in a 44px tap area.
- Colour follows what's under it: black over the white body or a light image corner, white over a dark one. The popup samples the top-right of its image in the browser (`cornerIsDark` in `ml-promo-popup.client.tsx`); if the image can't be read (no CORS), it uses white.
- The live popup has no image, so the × is black today.
- Same for the newsletter popup (`ml-nlp__close`): icon only, tone set from its photo by `cornerIsDark` (now exported). With the current photo (light sky in the corner) the × is black.

## Back office restyle to the web-app-craft foundations (2026-11-12)
- `app/(admin)/admin.css` rewritten on tokens (spacing 4/8/12/16/24/32/48/64, type roles 13/14/16/18/20/25-31/39, radii by hierarchy, one control height). Class names unchanged, so no page markup moved.
- Brand from Design Direction.md: navy `#0D1A20` (sidebar, ink, primary buttons) and orange `#FF3C00` (current page, badges, focus, sales chart only). Replaces `#0b0b0b` and the three oranges (`#f26b1d`, `#ff4000`, `#ff6a33`). Inter, self-hosted as on the shop, 400 and 700 only. Kept as the one typeface by the brand direction although the skill avoids Inter for display on marketing pages.
- Controls: inputs, selects, date fields and buttons all 44px (48px under 768px), 16px side padding, chevron 16px from the right; field text no longer inherits the bold label.
- Account menu to the dropdown rules: 4px panel padding, 12px panel radius, 8px item radius, 40px items (44px on touch).
- Tables: sentence-case headers (no tracked capitals), 12x16 cells, row hover, names as bold links without underline (44px tap height), codes and first column on one line, dates never break mid-date (`fmtDate`/`fmtDay` use non-breaking spaces), long notes/descriptions/titles wrap (`adm-wrap`), category paths on one line (`adm-nowrap`).
- Sidebar group names in sentence case. Sign-in screens: plain navy ground (no orange glow gradient). Stat cards: no hover shadow.
- Dark mode is its own palette under prefers-color-scheme: base `#11171A`, cards `#1B2226`, raised `#242C30`, text `#E0E4E6`/`#A0AAB0`, orange lifted to `#FF8A5C`.
- Phones: filter rows stack full width; card padding 16.
- Inline spacing in 20 admin pages snapped to the grid (print labels and docket print untouched). "→" removed from admin links (English and Tetun).
- Checked: dashboard, sales, staff, add staff, products, stock, settings at 1280 and 390, light and dark; account menu open. layout-check.js not run (Playwright not installed here); measured in the browser instead: 3 font sizes and 2 weights on the sales list, controls 44px, no off-grid spacing.

## Back office empty lists show a skeleton table (2026-11-12)
- `app/(admin)/admin/(app)/EmptyRows.tsx`: `EmptyRows` puts the empty message in one row under the real headers, centred both ways (no placeholder rows, Han 12 Nov). `EmptyTable` is the whole table for a page that had only a sentence before (Customisation).
- 62 empty rows across 44 pages now use it. On a phone the message stays inside the visible part of a sideways-scrolling table (sticky, sized with a container query).
- Tetun added for the Customisation headers (Job, Service, Sale, Due, Machine and operator).

## craft-check in the repo, back office fixes from it (2026-11-12)
- Playwright is a dev dependency. `scripts/slop-check.py` and `scripts/layout-check.js` are copies of the vault master; `npm run craft-check` scans the back office source, `npm run layout-check -- <url> <width> [dark]` measures a page. `STORAGE=<file>` loads a saved Playwright sign-in for pages behind the login (keep that file out of the repo).
- Fixed from the run at 390 and 1280, light and dark: sidebar links, collapse button, logo, password eye, language switch and pager buttons are 44px targets; icons are one stroke (2) and sizes 16/20/24; text on the navy uses `--side-ink-hi` instead of pure white; badges and the avatar use `--badge` (orange with navy text in light, lifted orange with dark text in dark, both 5:1+); the active link tint follows the dark palette; badges on the type scale; page intros capped at about 70 characters; skip link added; the login screen is a `main`; the printed delivery docket labels are sentence case without tracking; the pager lost its arrow.
- Flags kept, with reasons: h1 ≥ 49px, 18px body and 96px section padding are marketing-page rules, not a dense back office; "accent covers 100%" counts the brand navy as saturated (it is the structural 30%, not the accent); no footer or skip link on the single-card sign-in screen; the "Today" chart label is measured by `color` while it is painted by `fill`; Inter as display is the brand direction; SignDelivery's three photo slots are a real grid; the purchasing "before → after" arrow is data.

## Purchase orders laid out like Shopify's (2026-11-12)
- New and detail pages: Back, title with status and actions; a split card for supplier | deliver to; a row of terms (currency, expected on, reference; payment terms on the detail page); a Products card with the find-and-add search above the lines table; then Additional details (note, drafted by) and Freight, duty and fees on the left, Cost summary on the right. Receive, receipts and the workflow buttons follow. Styles under `.adm-po*` in `admin.css`.
- On a new order, products are added after the draft exists (unchanged flow); the Products card says so.
- The 1280px cap on back-office page content is gone, so tables use the full panel width (Han, 12 Nov).

## School storefront removed (2026-11-12, Han)
- Gone: the back-office Schools pages and menu item, the `school_storefront.manage` permission, join codes, the customer "School uniforms" card and `/account/school` shop, school prices in pricing (price order is now price list, then retail), `joinSchool`, `schoolShop`, `resetJoinCode`, `setSchoolItem`, and "school" as a choice for new accounts, price lists, promotions and deposit rules. The variant finder the price lists used moved to `accounts/price-lists/variants.ts`.
- Kept on purpose: the `school_items` table, `customer_accounts.school_id` and `companies.join_code`, and existing rows of type `school`. Dropping them is a migration (backup, tested down path, staging first, Han's OK for production), so it is left for a reviewed migration. The School uniforms category, menus and marketing copy stay: that is product, not the school shop.
- Consequence: customisation jobs were created only from named school items, so no new jobs can come from checkout now. The Customisation board, proofs and job code remain; a way to order personalised or logo items on normal products is the open decision.
- Seed demo: the two schools are business accounts now. Tests: the school acceptance and setup tests are replaced by one test that names on an item are refused; 486 pass.

## New purchase order editor, like Shopify's (2026-11-12, Han)
- `/admin/purchasing/orders/new` is one editor (`NewPoForm.client.tsx`): a "Select supplier → Select destination" pair of searchable pickers (destination preset when there is one location), a products table (product, supplier SKU, qty, cost, total, remove) and a "Search products to add" row that opens an Add products dialog. On the right: Cost summary (variants, items, total) and Purchase order details (expected on, reference, note to supplier, terms and currency chips). Tags were left out.
- The dialog searches tracked, non-archived catalogue items (`browsePoItems`, name, SKU or barcode, 60 at a time), grouped by product with a checkbox per variant and per product, the summed Available, and "n variants selected". Items already on the order are ticked and disabled. Cost defaults to the supplier's last cost, otherwise the average cost.
- `createPo` takes `lines` and writes them in the same transaction as the order (repeats of an item merged, quantity 1–1,000,000, cost a whole number of cents ≥ 0, unknown items refused), then sets the goods total. The draft opens on its detail page as before.
- Phone: pickers full width with 48px rows; each line becomes a small card with labelled qty and cost.
- Test added for creating a draft with lines; 487 pass.

## Sidebar laid out like Shopify's (2026-11-12, Han)
- Top level: Home, Approvals, Orders, Products, Customers, Discounts, Analytics, Finance, Staff. Each section is one link (its first page the role may open); its other pages list under it, without icons, only while you are in that section. Icons-only sidebar: the open section's pages show their own icons between hairlines.
- Same pages and permissions as before; none added or removed. Moves: purchasing (purchase orders, suppliers, bills, returns to supplier) and shipments go under Products with the stock pages; accounts and tenders under Customers; devices and audit log under Staff. Renamed: Dashboard → Home, Sales → Orders, Stock → Inventory, Promotions → Discounts (section), Reports → Analytics (section). Shopify's Growth, Content and Markets have no pages here, so they are not in the menu.
- Page titles follow the menu: Home, Orders, Inventory, Discounts, Customers (tab title and heading). Finance and Analytics open Bank transfers and Reports, which keep their own titles.

## 16 Nov 2026 — m8: MySQL/MariaDB showcase build (branch feature/m8-mysql-showcase)
- Why: a showcase on Hostinger's Node.js hosting, whose databases are MySQL/MariaDB. Not for production; main stays on Postgres.
- Schema: every schema.ts on drizzle mysql-core; one generated migration in lib/db/mysql-migrations (100 tables).
- Client: mysql2 pool, UTC session time zone, decimals as numbers, DATE as strings. withOrg() is a plain transaction (no row-level security; single organisation).
- Queries: .returning() → $returningId()/select-back/affectedRows; upserts → onDuplicateKeyUpdate/ignore; Postgres SQL (casts, ilike, intervals, generate_series, distinct on, time zones, full join, advisory lock) rewritten. Dili day = UTC + 9 hours.
- Ledger qty_after/lot_qty_after now computed in modules/inventory/service.ts (was a Postgres trigger).
- Dropped Postgres-only guards (5 tests skipped): append-only ledger and audit triggers, deferred stock-level check, period-lock trigger. The till's own closed-period check remains.
- Data: scripts/pg-to-mysql.ts copies a Postgres database into MySQL. Local: MYSQL_DATABASE_URL / MYSQL_TEST_DATABASE_URL in .env.local.
- Checks: tsc clean, 482 tests pass (5 skipped), next build passes, storefront and all 26 back-office pages load from MariaDB 12.
- 2026-11-30 Role simulation fixes (TEST-REPORT-2026-11-29.md): all high, medium and low findings of both rounds, with the partial items listed there. Fresh-database setup on MySQL fixed: `db:seed` now creates the organisation row and fills empty `price_cents`/`compare_at_cents` (a catalogue imported earlier left them empty, so the back office, till and checkout saw no prices), and `db:import` fills them. **On Hostinger's database: `npm run db:backup`, then `npm run db:seed` once (Han's OK first).** Fresh setup order: `db:migrate`, `db:seed -- test-staff` (dev only), `db:import`, `db:seed`, `catalogue:apply`, register a till at DIL-01, `db:seed-demo` (dev only). Next 15.5.29 and a postcss/esbuild override: `npm audit` clean. Checks: tsc, eslint (0 errors), 533 tests, webpack build.

## 10 Dec 2026 — PostgreSQL build (repo website-mr-loriku-postgres)
- Why: the Postgres repo (deploys via Coolify) had received the MySQL code by mistake. This converts the current code (cc5d8ff) to PostgreSQL; the MySQL repo is unchanged.
- Schema: every schema.ts on drizzle pg-core (bigserial ids, timestamptz(3), jsonb, numeric). One fresh migration, lib/db/migrations/0000_init.sql (104 tables); the old Nov Postgres migrations and lib/db/mysql-migrations are gone.
- The server runs pending migrations when it starts (instrumentation-node.ts; SKIP_DB_MIGRATE=1 turns it off), so a Coolify deploy needs no migrate step. The database must be empty or already on this migration set: an older schema makes the first migration fail.
- Client: postgres-js, UTC session, bigint/numeric results as JS numbers (as before), Date parameters in raw SQL sent as ISO text. withOrg() stays a plain transaction: no row-level security, one login (DATABASE_URL; MIGRATION_DATABASE_URL optional).
- Queries: upserts → onConflictDoUpdate/onConflictDoNothing with explicit targets; MySQL SQL rewritten (intervals, DATE_FORMAT → to_char, JSON functions → jsonb operators, multi-table UPDATE → UPDATE … FROM, aggregate FOR UPDATE → LOCK TABLE, max(boolean) → bool_or); searches use ilike (MySQL's collation was case-insensitive); the duplicate-bill insert runs in a savepoint.
- Still not here (5 tests skipped, as in the MySQL build): append-only ledger/audit triggers, deferred stock-level check, period-lock trigger.
- Local: DATABASE_URL → mrloriku_pg, TEST_DATABASE_URL → mrloriku_pg_test (vitest). Fresh setup: start the server (or `npx drizzle-kit migrate`), `db:seed`, `db:import`, `db:seed` again to place products, `db:seed -- test-staff` and `db:seed-demo` for dev only.
- Checks: tsc clean, eslint 0 errors, 773 tests pass (5 skipped), next build passes; storefront, embroidery, checkout, till and all back-office pages load from Postgres 17.
