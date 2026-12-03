# QA loop, 3 Dec 2026

Branch `qa/loop-2026-12-03`, cut from `main`. All testing ran on the local test database `mrloriku_showcase_test` against the dev server on `localhost:3110`. No production database, Hostinger or live Shopify theme was touched.

How it was run: each iteration had four walk-through testers in parallel (shopper and business buyer, till and approvals, orders/stock/purchasing, finance/owner/permissions). They clicked through the site in headless Chrome at 1280 px and 390 px, and checked the main screens in Tetun. Fixes were then made by area, one writer per set of files. Proof screenshots are in `qa-loop-shots/` and in the testers' scratch folders.

Raw findings, with steps and screenshots: scratchpad `qa1-shopper/`, `qa1-till/`, `qa1-ops/`, `qa1-fin/` (ids S-, T-, O-, F-).

Severity: **high** = money, stock, permissions or data loss; **medium** = wrong or blocked workflow; **low** = clarity or polish.

## Iteration 1

### Earlier highs (29 Nov report) re-checked
H2, H3, H4, H5, H6, H7, H8 and H9 hold, and so does R2-H4/H5. M4 and M5 are fixed. M6 was only partly fixed (void requests): now fixed as T-7. M7 had regressed on the till cart: now fixed as T-5.

### Highs (8 found, 7 fixed, 1 left for a decision)

| Id | Role | Finding | Status |
|---|---|---|---|
| L1-T1 | Cashier | Raising a discount after a $5 approval re-used the old approval: the till took $9.90 and printed a receipt, then the server refused the sale | Fixed: `modules/approvals/service.ts:99`, `Till.tsx` |
| L1-T2 | Cashier | Two tabs on one till issued the same sale number; the second sale was lost | Fixed: one till tab at a time (browser lock), `Till.tsx:157` |
| L1-T3 | Cashier | A refused session close left the till in a session the server never had; every later sale was refused | Fixed: open/close wait for the server online; queued close restored if refused |
| L1-T4 | Cashier | A refused sale could be dismissed on the till and never reached anyone | Fixed: Managers and Owner are notified, kept in the audit log (`modules/sales/service.ts:194-240`) |
| L1-F1 | Accountant | Payments, bills and receipts could be dated in 1999; those months could never be closed | Fixed: 366-day floor, supplier payment can't predate its bill, older months with postings listed for closing |
| L1-F2 | Accountant | Bank import dropped a second identical transfer in the same file | Fixed: `modules/finance/service.ts:179` |
| L1-F3 | Accountant | Bank CSV `1,234.56` read as $1.00, `1.234,56` as $1.23, bad dates as "Invalid Date" | Fixed: amounts parsed properly; unclear rows stop the import and are named |
| L1-O1 | Logistics | An unpaid "pay on order" bank-transfer order could be docketed, dispatched and signed for | **Not fixed: needs your rule** (see questions) |

### Mediums (35 found, 31 fixed, 1 partly, 3 left)
Fixed:
- **Till:** T-5 (390 px cart), T-6 (asking again after a rejection), T-7 (void requests kept and re-checked), T-8 (part-paid needs a name or phone; balance on the receipt), T-9 (approvers see items, prices and the sale number), T-10 (shared barcodes), T-11, T-12 (editing no longer drops approvals; PIN approvals only cover their amount), T-13 (void asks first).
- **Operations:** O-2 (double-click made two quotes, POs, dockets or bills), O-3 (a proof must be a link, with all logos present), O-4 (damaged stock can go back to the supplier), O-5 (a second bill only fills in what is still unbilled), O-7 (Find kept typed details), O-9 (damaged-delivery return: what's owed and when a drawer is needed), O-10 (reorder buttons and location filter).
- **Finance:** F-4, F-5 (two-tab conflict shows a message, not a crash), F-6 (amount caps), F-7 (apply account credit to open invoices), F-9 (tender total counts money taken only), F-12 (audit shows who approved), F-13 (bank page layout).
- **Storefront:**
  - S-1: description tables widened phone pages to 612 px.
  - S-2: two tabs placed the same cart twice.
  - S-3: stock for the chosen size is shown before ordering, and orders that are fully back-ordered say "Waiting for stock".
  - S-4: cancelling an order now asks first.
  - S-5: checkout now shows the buyer's prices and promotion, so the total matches the placed order; the order page no longer takes the discount off twice.
  - S-6: the over-limit message.
  - S-8: a pending business applicant could sign in by email code.

Partly fixed: F-8 (the daily sales report and the journal still differ, but the reason is now explained on both pages).

Not fixed:
- O-6 and F-10: business rules (see questions).
- O-8: needs a schema change (see questions).
- S-7: Tetun on the storefront. Only the account and portal pages are translated today. It's a feature-sized job, not a fix.
- F-11: buyer and viewer portal users. This is a feature.

### Lows (about 60 found, about 45 fixed)
Fixed include:
- Till: T-14 to T-18, T-20, T-21, T-22, T-23.
- Operations: O-11 to O-27, O-29 to O-31, O-33.
- Finance: F-14, F-16, F-17, F-20, F-21, and part of F-15, F-18 and F-19.
- Storefront: S-9, S-11/O-32 (no popups on cart and embroidery), S-13, S-14, S-17.
- Lint: the stray `mr-loriku-theme/` folder is now ignored, so there are 0 errors.

Left:
- Till T-19: the receipt is still English only; there's no language switch on the till.
- Operations O-28: too vague to act on.
- Finance:
  - PIN 0000 is still accepted.
  - Forbidden pages return HTTP 200.
  - Raw role keys and JSON still show in the audit log.
  - F-22 is test-data clutter.
- Storefront:
  - S-10: sign-in lands on the home page; this is by design.
  - S-12, S-15, S-16 (hydration warning).
  - S-18: test-suite areas in the test DB.
  - S-19 and S-21: product data and the bank name.
  - S-20 and S-22: product decisions.

### Checks
- `tsc`: pass.
- `eslint`: 0 errors, 12 warnings.
- `vitest`, whole suite: 588 passed, 5 skipped.
- `next build`: pass.

New tests:
- `tests/qa-loop-till.test.ts`: 6 tests.
- `tests/qa-loop-ops.test.ts`: 14 tests.
- `tests/qa-loop-fin.test.ts`: 12 tests.
- 4 storefront tests at the end of `tests/orders.test.ts`.

### Rules picked during fixing (easy to change)
- Part-paid till sales need a name or phone. The alternative was Manager approval.
- Refused till sales notify Managers and the Owner, not Accountants.
- Finance documents can't be dated more than 366 days back. This stands in for a business opening date, which isn't a setting today.
- Stock changes above 100,000 units are refused.
- After a PO is approved, "Add cost" is limited to an approver who isn't the drafter, or the Owner.

### Migrations
None from this loop. (Two pre-existing uncommitted migrations, `0001_saved_lists` and `0002_special_prices`, were already in the working tree and were not created here.)

### Test data left in the test database
- Records are prefixed `QA1` or listed in each tester's notes.
- Till devices: DEV-105/T88 and DEV-112/T95.
- Orders: ORD-26-00295 to 00320.
- Approvals: APR-26-00345 to 00386.
- Company QA1-Fin Co (B-0098).

## Iteration 2

Focus: the areas changed in iteration 1, plus what iteration 1 couldn't reach: a business buyer after approval, returns, the proof link and Tetun. Raw findings are in scratchpad `qa2-shopper/`, `qa2-tillfin/` and `qa2-ops/` (ids S2-, TF2-, O2-).

### Highs (7 found, 7 fixed)
| Id | Role | Finding | Status |
|---|---|---|---|
| L2-S1 | Sales / business buyer | Admin quotes ignored the customer's special price: QT-26-00305 was sent at $735 instead of $525 | Fixed: `modules/orders/quotes.ts` `accountPrices`; Find and save use the account's price |
| L2-S2 | Shopper | Two tabs still placed the same cart twice (the L1 S-2 fix overwrote its id while the cart was loading) | Fixed: `Checkout.client.tsx:46`; re-tested, both tabs land on one order at 1280 and 390 |
| L2-TF1 | Cashier | Voiding a sale paid by a transfer that never arrived "refunded" money that never came in, and the transfer could still be marked received | Fixed: `modules/sales/service.ts:647`, `Till.tsx` |
| L2-TF2 | Cashier | The tab waiting for the one-tab lock took over with a stale sale number and cart | Fixed: `Till.tsx:130` reads saved state only after it gets the lock |
| L2-TF3 | Cashier | An offline close followed by an offline open lost the new session's sales | Fixed (minimal): a new session can't open offline until the close has synced (`Till.tsx:361`) |
| L2-TF4 | Cashier / Accountant | A till with a wrong clock posted a sale dated 2025 into today's session | Fixed: sales dated before their session, or older than the offline limit, are refused (`sales/service.ts:295`) |
| L2-TF5 | Cashier | A $5 discount approval stayed on after swapping the item for a cheaper one, so it went from 25% to 50% | Fixed: the approval is tied to its items and prices, on the till and the server (`sales/service.ts:562`) |

### Mediums (16 found, 15 fixed, 1 left)
- **Fixed, operations:**
  - O2-1 / S2-17: proof links must be https or a site path.
  - O2-2: each logo needs an artwork link.
  - O2-3: a partly approved return now says what to do.
  - O2-4: the awaited transfer drops after a return.
  - O2-5: a double-clicked transfer makes one transfer.
  - O2-6: a failed quote save keeps what was typed.
  - O2-7: reorder works on a phone.
- **Fixed, storefront:**
  - S2-3: whole-number return quantities.
  - S2-4: the credit-limit label says that blank or 0 means no buying on account.
  - S2-5: staff notes are off the customer's quote page and PDF.
  - S2-6: the proof page has an "Open the proof" link and lists the items.
  - S2-8: the pickup message for ready and collected orders.
- **Fixed, till:**
  - TF2-6: a transfer with no reference counts as unpaid.
  - TF2-7: the approval page fits 390 px.
  - TF2-8: the refused-sale notice lists the items.
- **Not fixed:** S2-7. A signed-in buyer's quote request isn't tied to their account, and there's no quotes list in the account. That's a feature.

### Lows (34 found, 24 fixed)
Fixed:
- Operations: O2-8 to O2-15, O2-20, O2-21 and O2-23 (O2-12 partly).
- Storefront: S2-9, S2-13, S2-18, S2-19 and S2-20.
- Till and finance: TF2-9 and TF2-11 to TF2-13.

Left:
- O2-16, O2-17, O2-18, O2-19 and O2-22.
- S2-10: "Your price: N/A" is by design.
- S2-11, S2-12, S2-14, S2-15, S2-16 and S2-21 (storefront Tetun, part of S-7).
- TF2-10.

### Checks
- tsc: pass.
- eslint: 0 errors, 12 warnings.
- vitest, whole suite: 36 files, 612 passed, 5 skipped.
- next build: pass.

Re-walked in the browser: two-tab checkout, and reorder, new quote, transfers and approvals at 390 and 1280. Screenshots are `qa-loop-shots/L2-*`.

New tests:
- `tests/qa-loop2-ops.test.ts`: 13 tests.
- `tests/qa-loop2-till.test.ts`: 11 tests.
- Changed tests:
  - `tests/finance.test.ts`: an ancient-date sale is now refused, and nameless transfers now carry a name.
  - `tests/finance-round2.test.ts`: nameless transfers now carry a name.
  - `tests/qa-loop-ops.test.ts`: the discarded-count message.

### Rules picked during fixing
- **Offline sales:** they're refused when dated more than about 25 hours back (the till's offline limit plus an hour) or before their session opened. Managers get the itemised notice and the audit log keeps them, but they aren't recorded as sales. The alternative is to accept them flagged for a manager.
- **Logo on file:** a job whose artwork says "Logo on file from an earlier order" now needs the earlier file's link before a proof can go out.

### Found while checking: business team users removed
The business team-user feature was removed in the uncommitted work that predates this loop, and it is now in commit 46a2d31. It covered buyer and viewer logins, branch-only buying and buyer approval limits (`setCompanyUser`, and the approval check in `placeOrder`). The QA loop didn't make this change. Confirm it was intended.
