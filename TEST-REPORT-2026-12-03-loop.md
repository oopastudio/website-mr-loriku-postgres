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

## Iteration 3

Focus: re-walk the iteration 2 fixes. Raw findings are in scratchpad `qa3-shopops/` (SO3-) and `qa3-tillfin/` (TF3-).

The dev server had been running pre-iteration-2 code since 12:21. I restarted it, and all seven iteration 2 till and finance server fixes were then re-tested live: TF2-1, 4, 5, 6, 8, 9 and 12 hold.

### Highs (3 found, 3 fixed)
| Id | Role | Finding | Status |
|---|---|---|---|
| L3-SO1 | Sales / Manager | Back-office money fields read "12,50" as $1,250.00. This affected quotes, returns, PO costs, special prices, price lists, promotions, orders, customisation, tenders and approvals. | Fixed: one shared parser, `lib/money-input.ts`, used by every back-office money field. A decimal comma is read as a decimal point, comma thousands are read as thousands, and anything else is refused. |
| L3-TF1 | Cashier | A till with a wrong clock took the money and printed a receipt, and then the server refused the sale. | Fixed: the till corrects its time with the server's clock, warns when the clock is more than 5 minutes off, and shows a clear message if a sale is refused (`Till.tsx:58-64`, `:154-163`, `:301`). |
| L3-TF2 | Cashier | A one-letter transfer reference counted as paid. | Fixed: a reference needs at least 4 letters or digits; anything shorter counts as no reference (`sales/service.ts:211`). |

### Mediums (8 found, 8 fixed)
- SO3-2: a double-click on "Ask for approval" makes one request.
- SO3-3: a website quote keeps the colour.
- SO3-4: a quote accepted while signed in goes on the customer's account.
- SO3-5: accounts that can't buy on account say "Pays on order" everywhere.
- SO3-6: a price staff type by hand on a special-price account is kept. Find and blank prices take the account price, and the save message names the lines that changed.
- TF3-3: a refused sale is marked "Refused, not recorded", with no void.
- TF3-4: the offline-close block says what to do, and training mode is still allowed.
- TF3-5 / TF3-6: a refused offline close shows a toast. On a void where nothing was received, the button says "Void sale" and the approval shows what is given back.

### Lows (24 found, 18 fixed or partly fixed)
- **Fixed:**
  - storefront and operations: SO3-8, 9, 10, 13, 14, 16, 17, 19, 22, 24 and 26;
  - till and finance: TF3-7 and TF3-8.
- **Partly fixed:** SO3-18, 21 and 23.
- **Left:**
  - SO3-7: the approval page compares against the list price.
  - SO3-11: the proof page lists service lines. This needs a link between garments and jobs.
  - SO3-12: a Manager can approve a return below the cheapest item.
  - SO3-15: the transfer on a fully returned unpaid order shows "refunded".
  - SO3-20: the cart has no 9,999 cap. Checkout refuses it.
  - SO3-25: the proof page hydration warning.

### Checks
- tsc: pass.
- eslint: 0 errors, 12 warnings.
- vitest, whole suite: 38 files, 633 passed, 5 skipped.
- next build: pass.

Re-walked in the browser:
- TF3 fixes, by the fixer at 1280 and 390:
  - the clock 65 minutes fast and 10 minutes slow;
  - offline close, then a training session;
  - a refused sale.
- Accounts applications at 1280: Approve and Decline are now on screen. Screenshots are in `qa-loop-shots/L3-*`.

New tests:
- `tests/qa-loop3-shopops.test.ts`: 15 tests.
- `tests/qa-loop3-till.test.ts`: 8 tests.
- One test reference in `tests/finance.test.ts` changed from 'X1' to 'TRX1'.

### Rules picked during fixing
- **Till clock:** a wrong clock now gets a warning banner, not a block, because sales are dated by the server's clock.
- **Short transfer references:** a short reference is treated as none, so the sale waits for the bank statement.
- **Blank quote price:** a blank price on a catalogue quote line now means "use the account or shop price". Before, it meant $0.

### Open question found
Till bank transfers that have a reference are saved as paid and never reach Finance › Bank matching. A transfer that never arrives isn't flagged anywhere. Should they wait for the statement, like online orders?

## Iteration 4

Focus: re-walk the iteration 3 changes, plus the least-tested areas: the embroidery flow from start to finish, settings, staff, promotions, price lists, exchange rates and accounts admin. Raw findings are in scratchpad `qa4-shop/` (W4-) and `qa4-back/` (B4-).

### Highs (3 found, 3 fixed)
| Id | Role | Finding | Status |
|---|---|---|---|
| L4-W1 | Shopper | The product-page Customize studio showed an embroidery price ($11.50 per item plus $20 setup), but checkout charged the garments only and made no job | Fixed (minimal): the studio offers UV DTF stickers only. "Add embroidery" opens `/embroidery` with the product, size and quantity filled in. A cart line saved with studio embroidery is flagged, and checkout refuses it (`product-information.client.tsx:815`, `lib/cart.tsx:11`, `Checkout.client.tsx:105`). **Needs your call, see below.** |
| L4-B1 | Manager | A bundle promotion with a blank or negative price made the bundle free, or took off more than the items cost | Fixed: the price must be above 0, and no discount can exceed the lines it applies to (`modules/orders/promotions.ts:39,122`) |
| L4-B2 | Manager | A Manager could find out anyone's till PIN, the Owner's included, through the "already in use" message | Fixed: a reset now generates a random unused PIN, shown once. Managers no longer type PINs (`modules/identity/admin.ts:43,135`) |

### Mediums (18 found, 17 fixed, 1 left)
- **Storefront:**
  - W4-2: text can't go on a logo's spot.
  - W4-3: text-only orders say there's no proof.
  - W4-4: placements are no longer cut off.
  - W4-5: the quote page fits 390 px.
  - W4-6: two tabs no longer wipe each other's cart.
- **Back office, range checks with clear messages (B4-5 to B4-10):**
  - quote deposit;
  - blank free-text prices;
  - supplier cost;
  - the zone's "Free from";
  - promotion values and percent;
  - credit limit;
  - terms from 0 to 365 days.
- **Back office, other:**
  - B4-3: changing a quote's account re-prices old special prices, and the save message names them.
  - B4-4: a walk-in quote is linked only when its email or phone matches the customer.
  - B4-11: the Accountant can set terms and credit.
  - B4-12: the price list fits 390 px.
  - B4-13: the three cents settings are now typed in dollars.
  - B4-15: an exchange rate more than 10× off needs confirming.
- **Not fixed:** B4-14, audit log filters by person, record or date. That's a feature.

### Lows (35 found, about 22 fixed)
- **Fixed, storefront:**
  - W4-11: Back in the wizard.
  - W4-12: the name-cut message.
  - W4-13: logos from 10 to 15 MB failed; the middleware body limit was the cause.
  - W4-15, 16, 17, 21 and 23.
- **Fixed, back office:** B4-16 to B4-21, B4-23, B4-25, B4-27 and B4-30.
- **Left:**
  - W4-7 to 10, W4-18 to 20, W4-22 and W4-24 to 26: features. These include editing a profile and addresses, stock in the wizard, and the drop-off reminder.
  - B4-22, 24, 26, 28 and 29.

### Checks
- tsc: pass.
- eslint: 0 errors, 12 warnings.
- vitest, whole suite: 40 files, 662 passed, 5 skipped.
- next build: pass.

Re-walked in the browser at 1280 and 390:
- W4-1 (product page, wizard, cart, checkout);
- W4-2;
- W4-6 (two tabs);
- B4-2 (PIN reset);
- B4-12 (price list).

Screenshots are `qa-loop-shots/L4-*`.

New tests:
- `tests/qa-loop4-shop.test.ts`: 14 tests.
- `tests/qa-loop4-back.test.ts`: 16 tests.

### Decisions for you from iteration 4
- **Customize studio (W4-1):** embroidery was taken out of the product-page studio, because the studio's choices can't become a charged order. Each spot can have its own text, and text can share a spot with a logo. Putting it back is a one-line change, `canEmb: false` in `product-information.client.tsx`, but it then needs a real checkout path.
- **UV DTF stickers in the studio** have the same gap: a price is shown that checkout never charges, and staff never see the request. They're still allowed, so hard-surface items aren't a dead end. Should stickers be charged, quoted, or sent to the quote form?
- **Q4-1, the setup fee:** any guest can pick "You have it from an earlier order" and skip the $20–50 setup fee, and nothing checks it. Keep it, or limit it to signed-in customers with an earlier embroidery job?
- **Till PINs:** new staff get their till PIN from their own staff page, generated by the system.

## Iteration 5 (last)

Focus: re-walk the iteration 4 changes, then the flows walked least so far, end to end:
- customer return, delivery order and business buying on account;
- a full purchasing cycle;
- stock transfer and count;
- month close;
- a full till day.

Raw findings are in scratchpad `qa5-shop/` (W5-) and `qa5-back/` (B5-).

### Highs (3 found, 3 fixed)
| Id | Role | Finding | Status |
|---|---|---|---|
| L5-W1 | Shopper / staff | A promotion's discount was spread over every order line, so a return of full-price shorts refunded $79.65 instead of $91.70 | Fixed: each promotion's discount goes only on the lines it covers (`promotions.ts:16,91`, `checkout.ts:196-222`). Re-walked: refund $91.70 |
| L5-W2 | Business buyer | On-account orders ignored the credit limit: B-0099, with a $1,000 limit, reached $2,040 in open orders | Fixed: open on-account orders count against the limit, and an order going over is held for staff approval (`customers/service.ts:102`, `checkout.ts:297`) |
| L5-B1 | Shopper / Manager | Stackable promotions discounted the same units twice: 16 polos worth $318.40 came to $0.00 | Fixed: stacked promotions apply in turn, unit by unit (`promotions.ts:25-69,113-124`). Re-walked: $6.00 |

### Mediums (10 found, 10 fixed)
- **Storefront:**
  - W5-3: logo and text positions are checked on the server.
  - W5-4: a long placement gets a message instead of a crash.
  - W5-5: a bank-transfer refund tells staff to send it, and tells the customer.
  - W5-6: placing an order removes only the ordered lines.
- **Back office:**
  - B5-2: money is capped at $1,000,000 and quantities at 100,000, so no more 500 errors.
  - B5-3: the credit limit has a cap.
  - B5-4: a supplier credit can be at the real landed cost.
  - B5-5: a wallet payment with no reference waits like a bank transfer.
  - B5-6: a $0 order is saved as paid.

### Lows (22 found, 15 fixed)
- **Fixed:**
  - W5-7, 8, 9, 10, 11 and 15;
  - B5-7, 8, 10 and 11;
  - B5-9: the month-close confirmation lists open till sessions.
- **Left:**
  - W5-12: the delivery area isn't stored.
  - W5-13: there's no business account page.
  - W5-14: sign-in and register pages aren't in Tetun.
  - B5-12: store credit isn't offered on the till.
  - B5-13: the credit-note amount.
  - B5-14: the dev server restarted on its own.

### Checks
- tsc: pass.
- eslint: 0 errors, 12 warnings.
- vitest, whole suite: 42 files, 690 passed, 5 skipped.
- next build: pass.

Re-walked at 1280 and 390:
- W5-1 (a full return);
- W5-2 (held orders);
- W5-6 (two tabs);
- B5-1 (checkout $6.00);
- B5-2 (range messages);
- B5-5 (wallet).

Screenshots are `qa-loop-shots/L5-*`.

New tests:
- `tests/qa-loop5-shop.test.ts`: 14 tests.
- `tests/qa-loop5-back.test.ts`: 14 tests.

### Rules picked during fixing
- **On-account over the limit:** the order is held for Owner or Accountant approval, not refused.
- **Bank-transfer refunds:** they're still booked as paid out at once; staff are told to send them. A real "refund to pay" state needs a schema change.
- **Caps:** $1,000,000 per typed amount and 100,000 per quantity.
- **Wallet payments:** without a reference they wait like a transfer, and are listed on Finance › Bank to be marked received.

### Test-DB cleanup
- Test staff EMP-385 and EMP-386 are deactivated.
- The bad AUD rate is reset.
- ORD-26-00833 is cancelled.
- The scratch file of generated PINs is deleted.

## Stop condition
5 iterations were run, which is the maximum. Iteration 5 still found highs, all fixed; nothing new was walked after the iteration 5 fixes apart from the fixers' own re-walks.

## Decisions implemented (Han, 3 Dec 2026)

Checks after this batch: tsc clean · eslint 0 errors / 12 warnings (baseline) · vitest 46 files, 728 passed, 5 skipped · `next build` ok. Screenshots `qa-loop-shots/D-*.png`.

1. **Unpaid orders don't leave** (closes L1-O1 / O-1). Docket, dispatch, signing and pickup handover are refused while money is owed (`modules/orders/unpaid.ts`). Terms accounts with a company pass. A Manager/Owner can release with a required reason; audited as `order.release_unpaid` and added to the order note. One release covers the whole order unless the amount owed grows. A deposit alone is not enough. Tests: `tests/unpaid-dispatch.test.ts` (10).
2. **Business accounts: one login each.** Team logins stay removed.
3. **Embroidery only through the wizard; stickers by quote.** The studio no longer prices stickers or adds them to the cart; "Request a quote" pre-fills the quote form (product, quantity, positions, sizes, artwork link). Old sticker cart lines are flagged and refused at checkout (browser-side only; placeOrder doesn't receive line properties).
4. **Logo from an earlier order** only for signed-in customers with an earlier embroidery job on their own account; disabled in the wizard with the reason, refused in placeOrder (`checkLogosOnFile`). Tests: `tests/embroidery-decisions.test.ts` (8).
5. **Cashier confirms transfers and wallets.** A required tick after the reference; without it the payment waits on Finance › Bank (name or phone needed). The server refuses an unconfirmed "paid". Audited as `payment.confirmed_at_till`.
6. **Refunds by transfer unchanged; old offline sales accepted and flagged.** Offline work older than ~25 h but within 366 days is recorded with the `check_date` flag and a notice to Owners and Managers. Future, >366 days, and old online dates are still refused. Tests: `tests/till-decisions.test.ts` (13).
7. Current rules kept.
8. **Customer features** (English only for now):
   - `/quote/find` re-sends quote links (same reply whatever the email, rate-limited, fresh link replaces the old one); quotes listed in `/account`.
   - "Ask to change my details" with a required reason, which notifies the Owner and Managers (rate-limited, idempotent). Staff make the change and email the customer by hand.
   - `/account/prices` lists every special and price-list price for business accounts.
   - Delivery needs an address of at least 8 characters and an area; the area is saved in the address text (`Area: …`) and shows on the order pages and docket.
   Tests: `tests/customer-features.test.ts` (8).

Not done: audit log filters (Han: not now).

### Left open for later
- Hydration warning seen at random at 390 on product and collection pages (not caused by this batch).
- Individual (non-company) accounts have no admin edit page for change requests.
- `acceptQuote` asks for an address but not a delivery area.
- The "Check date" order flag label has no Tetun entry.
