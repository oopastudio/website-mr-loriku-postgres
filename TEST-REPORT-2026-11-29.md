# Full-system test, 29 Nov 2026

**What was tested:** the full Next.js system on `main` (MySQL/MariaDB build): back office, till, approvals, orders, quotes, deliveries, inventory, purchasing, finance, storefront and customer portal. This is not the Shopify theme.

**How it was tested:**
- Six role testers (Owner, Manager, Cashier, Sales Staff, Logistics, Accountant) ran at the same time in Playwright, each signed in as its seeded test account, on `localhost:3110`.
- They used only the local test database `mrloriku_showcase_test`; the main showcase database didn't change.
- Every record they created starts with `SIM-<ROLE>`.

**Report only.** Nothing in the code was changed.

## Automated checks

| Check | Result |
|---|---|
| Type check (`tsc`) | Pass |
| Tests (`vitest`, test DB) | 482 passed, 5 skipped (Postgres-only guards, skipped by design on MySQL) |
| Schema check (`drizzle-kit check`) | Pass |
| Production build | Pass |
| Lint, app code | 0 errors, 11 warnings |
| Lint, `npm run check` as written | **Fails**: 54 errors, all in the stray `mr-loriku-theme/` folder (Shopify theme JS). Delete that folder, or add it and `shopify-theme/` to the ESLint ignores. |

## Coverage

| Role | Pages opened | Processes run end to end |
|---|---|---|
| Owner | 92 | staff lifecycle, settings, approvals, purchase order and receipt, reports vs lists, business account application and approval |
| Manager | 68 + 8 at phone width | till twice (sale, void, return, close), approvals, POs, staff limits, count, transfer, quote → order → docket → invoice |
| Cashier | 30+ | till: session, 6 sales, cash in, void request, return, exchange, close; phone width |
| Sales Staff | ~60 | 5 quotes, PDFs, conversions, deposit change, public quote request, portal application |
| Logistics | 45+ | transfer, docket and signed delivery with damage, stock adjustment, count, PO receipt, return to supplier, shipment, labels |
| Accountant | ~45 | journal arithmetic for the day, 3 bills with the three-way check, supplier payment and credits, bank matching, invoice and credit note, exports, Xero page |

Across all roles: no page crashed, and every sidebar link opened. Every URL a role must not open showed "Not available" or returned 403.

## High: money, stock or permissions go wrong

| # | Finding | Where | Found by |
|---|---|---|---|
| H1 | **Reject approves.** Clicking Reject on an approval request records it as approved. In the browser the submitted form loses its `decision` field, and the action treats a missing decision as approve. Reproduced twice. The same two-button pattern is on order approval (where a missing decision defaults to reject), customer returns, the buyer approval in the portal, and proof approval. | `approvals/actions.ts:12`, `approvals/[id]/page.tsx:72-73` | Owner (confirmed in code) |
| H2 | **Store credit on the till is free money.** A walk-in sale was paid in full with "Store credit": no customer, no balance check, nothing deducted. `recordSale` never calls `spendStoreCredit`. | `modules/sales/service.ts:143`, `modules/orders/returns.ts:222` | Cashier (confirmed in code) |
| H3 | **The till sells stock it doesn't have.** `allow_oversell` is false, but a 0-stock item sold; it was only flagged "Oversold" afterwards. The setting is passed to the till but never enforced. | `modules/sales/service.ts:123`, `till/Till.tsx` | Cashier (confirmed in code) |
| H4 | **Return and exchange cash go to the wrong drawer.** When two cash sessions are open at a location, the return page defaults to the first one. The cashier's drawer came up $7.50 short and the other one over. (3 Nov #3 is only half fixed.) | `customer-returns/[id]/page.tsx:180-183` | Cashier |
| H5 | **Delivery fees never reach the journal.** Till sales are summed from order lines only. A $105 + $3 delivery order posts $105 of sales, leaving receivables $3 in credit. | `modules/finance/journal.ts:52-55` | Accountant (confirmed in code) |
| H6 | **A delivery-exception return refunds an order nobody paid.** The return on a bank-transfer order with $0 paid is set to refund $35. Completing it would pay $35 out, from the cash drawer by default. Only orders on account are set to $0. | `modules/orders/fulfilment.ts:194-198`, `returns.ts:176-181` | Logistics, Accountant |
| H7 | **A count approved after stock moved posts a different change from what was approved.** The count showed +2. A later approved shrinkage of 1 was applied first, and approving the count then posted +3, silently undoing the shrinkage. | `modules/inventory/service.ts:271-274` | Logistics, Manager |
| H8 | **Logistics sees order money on the Orders list.** Order totals and paid/unpaid status appear on every row; the order detail page hides them correctly. | `orders/page.tsx:59-60` | Logistics (confirmed in code) |
| H9 | **Free-text quote lines skip approval.** A catalogue polo typed as a free-text line at $1.00 was sent to the customer with no approval. `concession()` only checks lines that have a `variantId`, so embroidery and service lines are never checked either. | `modules/orders/quotes.ts:101-113` | Sales Staff |

## Medium: a flow is broken or misleading

| # | Finding | Where |
|---|---|---|
| M1 | **The public quote request is thrown away.** The customer sees "Thanks, your request is in", but nothing is stored or emailed, and the photo upload returns a placeholder URL. | `app/api/quote/route.ts:17` (`TODO(backend)`), `api/quote/upload/route.ts:21` |
| M2 | **There's no screen to create, edit, price or archive a product.** Product detail offers only Category and Barcode. | `modules/catalogue/service.ts` |
| M3 | **There's no outbox page.** The "Messages waiting" counter is at 2,000+ because the worker isn't running locally. Nobody can see what an email contains or who it goes to. | dashboard |
| M4 | **Approval requests don't say what they're for.** A stock adjustment reads "For stock item 41", with no item, quantity or kind. An export request shows no row count. | `approvals/[id]/page.tsx:59` |
| M5 | **"Approve with changes" on a quote discount leaves the salesperson stuck.** Editing the quote to the approved amount recreates it with a new id, so the approval no longer applies and a second approval is needed. | `modules/orders/quotes.ts:88-93, 116-119` |
| M6 | **An approved till request can't be used once its popup is closed.** The Record button stays disabled. The till also never tells the cashier that a decision was made. | till |
| M7 | **The till cart is unusable at 390 px:** quantity and price controls are cut off. The return form hides the quantity and reason columns off-screen. | till, `customer-returns` |
| M8 | **Logistics can see and change the materials cost** on a customisation job (it holds neither `cost.view` nor `cost.edit`). | `customisation/[id]/page.tsx:173` |
| M9 | **Adding a document to a shipment also moves it to the next stage**, because "Move to" defaults to the next stage. | `shipments/[id]/page.tsx:128` |
| M10 | **A supplier credit can be future-dated** (bills and payments refuse future dates). | `modules/purchasing/payables.ts:314` |
| M11 | **A credit note is accepted on an unapproved account**, leaving it with a balance of −$2. | finance |
| M12 | **The future credit note CN-2027-00001 from the 3 Nov test is still there.** It makes the header balance and the statement differ by $1. | test data |
| M13 | **Report exports over the row limit are refused instead of becoming an approval request** (read in the code; no report is big enough to trigger it). Stock history correctly becomes a request. | `reports/export/route.ts` |

## Low: wording, layout and polish

- Cash session numbers are unpadded again (`CS-T147-261129-1`), which breaks 3 Nov #30 (`modules/sales/service.ts:~218`).
- Raw values on screen:
  - dates: statement opening and closing rows, "exp 2031-01-01", "Last month closed 1998-08";
  - status keys: "partially received", "exchange", "bank transfer";
  - ids instead of numbers: "lot 1856", "For order 10511";
  - money and phone formats: "$6239.75" with no thousands separator, "$-1,427.00", unformatted phones on the docket and the pro forma PDF.
- Negative numbers in report CSVs are written as `'-10.00`, so they don't import as numbers.
- The bank page heading caps the waiting list at "(200)" when 405 payments are waiting, and manual matching offers only the newest 200.
- Hydration errors on `/admin/purchasing/returns` (every load) and on the first load of reports, settings/fulfilment and PO detail.
- Forms are shown that the role can't save: company details for the Accountant, credit limit and terms for the Manager.
- The till approval API accepts requests from roles that don't need approval (Owner, Manager).
- The dashboard "Counts to approve" figure includes the Manager's own count.
- The first save of settings audits 11 unchanged document settings.
- The Owner can't receive a purchase order they drafted themselves; someone else has to.
- Pickup orders keep a delivery address. Deposits on quotes are free-form, and deposit rules are only applied at portal checkout.
- The quote's customer token sits in the URL after sending, so it ends up in browser history.
- The bank account name differs between the pro forma PDF ("Branditall Lda.") and the public order page ("Mr. Loriku Unipessoal Lda.").
- "Customers" in the Sales Staff menu opens Tenders. The Register page says "Sign in with your phone", but sign-in uses an email code.
- Tap targets under 44 px at phone width on most detail pages: Back and tabs are 36 px, and some inline links are 16–24 px. No page scrolls sideways.
- Test-data noise: about 650 test locations in every location dropdown, `pickup_slot_capacity` at 76, and Xero shows "54 sent" although it was never connected.

## 3 Nov fixes re-checked

| # | 3 Nov finding | Now |
|---|---|---|
| 1 | Return a voided sale | Holds |
| 2 | Void a returned sale | Holds |
| 3 | Refunds in the cash session | **Half**: a session is recorded, but the wrong drawer when two are open (H4) |
| 4 | Journal voids and returns | Holds (a void nets to $0; returns reverse sales and cost; exchanges go to receivables) |
| 5 | Orders on account counted twice | Holds |
| 6 | Quote discount lost on conversion | Holds (lines carry the discount; invoice matches) |
| 7 | Exception return refunds $0 | Holds for the amount; new problem with unpaid orders (H6) |
| 8 | CSV export ignores `data.export` | Holds (403 for every role without it) |
| 9 | Costs shown without `cost.view` | Holds on reports; materials field still exposed (M8) |
| 10 | Contact details and money shown to Logistics | Holds on order detail; **broken on the Orders list** (H8) |
| 11 | Sales Staff discounts without approval | Holds for discounts; **bypassed by free-text lines** (H9) |
| 12, 14–18 | Logistics changes and till voids as approvals, amounts and shifts on approvals, PO limit, replenishment | Hold (the PO limit over $500 was checked in the code only) |
| 20–28 | Closed categories, links to "Not available", credit notes, uncategorised count, merged roles, unused scopes, own-shift report, reorder, supplier credits | Hold (28 except future dates, M10) |
| 29 | Raw dates | **Partly back** (see Low) |
| 30 | Cash session padding | **Broken** |
| 31 | Sessions left open from an earlier day | Holds |

## Not tested

- Live Xero sync; actual emails (no Resend key, and the worker wasn't running); physical printing; barcode search (no variant has a barcode).
- Closing an accounting month (none was clearly test-only).
- Approving another person's PO over the Manager's limit (only the code was checked).
- Approval expiry and escalation (needs the worker).
- Forged server-action POSTs for Logistics (blocked by the local permission check; the UI was tested).

## Test records

All test records are in `mrloriku_showcase_test` and start with `SIM-OWNER`, `SIM-MANAGER`, `SIM-CASHIER`, `SIM-SALES`, `SIM-LOGISTICS` or `SIM-ACCOUNTANT`. Main records:
- **Orders and documents:**
  - orders ORD-26-00782 to 00789;
  - quotes QT-26-00161 to 00167;
  - returns RET-26-00178 to 00181;
  - bills BILL-26-00207 to 00210;
  - invoice INV-2026-03208/03209 and credit note CN-2026-00142.
- **Approvals:** APR-26-01040 to 01053.
- **Staff and tills:** staff EMP-642 to 646 (deactivated except 646); devices DEV-216 to 218.

Each tester's scripts, CSVs, PDFs and screenshots are in the session scratchpad under `roles/<role>/`.

---

# Round 2: after the high-severity fixes (29 Nov 2026, evening)

Branch `fix/high-severity-2026-11-29`, not committed. Same six roles, same local test database (`mrloriku_showcase_test`), same server on port 3110. Records are prefixed `SIM2-<ROLE>`.

Checks on the fix branch: type check clean, app lint 0 errors, 487 tests passed / 5 skipped (5 new in `tests/high-fixes-2026-11-29.test.ts` for H2, H3, H7, H9), production build passes.

## Fix verification

| # | Verdict | Evidence and anything left |
|---|---|---|
| H1 | **Fixed**, one new hole | Approvals, order decision and portal buyer decision: clicks work; a post with no, empty, wrong-case or bogus decision is refused; the Reject action with `decision=approve` still rejects; two tabs: the second is refused. **New (R2-H1):** typing a note and pressing Enter fires the first button, Approve (`approvals/[id]/page.tsx:72`); customer returns have the same layout. Proof approval not testable (see R2-M10). |
| H2 | **Fixed**, follow-ups | Till no longer offers store credit; server refuses offline, no account, unknown account, short balance. Follow-ups: R2-H2 (void doesn't give credit back), R2-M3 (any account chargeable; balance leaks in the error). |
| H3 | **Fixed on the server**, till gap | Over-stock online sales refused, including the second of two sales in a batch. **R2-H3:** the till takes payment and prints the receipt before the server refuses. |
| H4 | **Fixed** | Select required, defaults to "(yours)", shows openers; refunds landed in the chosen drawer; tampered or closed drawer refused. |
| H5 | **Fixed** | Journal 2020→today: 4,927 lines, 0 unbalanced entries or days. DIL-01 29 Nov sales $936.92 = lines $933.92 + fee $3.00. Two old days off by $10 come from portal orders whose totals hold $5 not recorded as a delivery fee (data, not code). |
| H6 | **Fixed for unpaid orders**, two gaps | Exception returns on an unpaid order are $0 and completing them pays nothing. **R2-M1:** the cap is fixed when the return opens, so a customer who pays later gets $0 for refused goods; the journal posts uncapped return-line amounts. Partly-paid case not run. |
| H7 | **Fixed**, two gaps | Count +2, later transfer −1, approval posted exactly +2. **R2-M2:** the expected figure is snapshotted at submission, not when the line was counted; a count whose move would take stock below 0 can't be approved and the page doesn't say why. |
| H8 | **Fixed** | Logistics sees no money on the Orders list, order and docket pages, print, dashboard or PO; every money export is 403. Owner still sees the columns. |
| H9 | **Fixed**, one bypass | Free-text lines need approval; forged Send refused; edits after approval lose it. **R2-H4:** renaming a catalogue row keeps its cheap variant id. Approver sees "Discount $0.00" (R2-L1). |

## New high findings

| # | Finding | Where | Found by |
|---|---|---|---|
| R2-H1 | **Enter in the note field approves.** A rejection reason typed and submitted with Enter approved APR-26-01077. Approve is the form's first submit button. Same layout on customer returns. | `approvals/[id]/page.tsx:72`, `customer-returns/[id]/page.tsx` | Manager |
| R2-H2 | **Voiding a store-credit till sale doesn't give the credit back.** S-T148-26-000906: order cancelled, −$15 refund payment written, account 5 still $6. Store-credit sub-ledger $1,274.25 vs journal $1,269.75 (also includes round-1 S-T148-26-000003, $19.50 taken from no account, which needs a correcting entry). | `modules/sales/service.ts` `voidSale` ~455-466 | Cashier, Accountant |
| R2-H3 | **The till completes a sale the server will refuse.** It shows "-1 in stock", takes payment, prints a receipt and change; sync refuses it. Cash is in the drawer but not on the system ($79.99 over at close), and the sale stays in Recent sales. | `till/Till.tsx` `complete()` ~218 | Cashier |
| R2-H4 | **H9 bypass: rename a catalogue row.** Cable ties (list $0.25) renamed to a polo, 20 × $0.25, sent without approval. The form's `variant_N` is trusted; two items list at $0, so any line can go at $0. | `modules/orders/quotes.ts:105-108`, `quotes/actions.ts:38-44` | Sales Staff |
| R2-H5 | **One quote becomes two orders.** Version 1 still offers "Create order" after version 2 is drafted; both were converted (ORD-26-00805 and 00806), stock committed twice. | `modules/orders/quotes.ts:199-208` | Sales Staff |
| R2-H6 | **Turning a quote into an order skips the credit hold and limit.** A company over its $5 limit got three on-account orders; a $2,790 terms order went through on a $1,000 limit. The portal correctly holds them. | `modules/orders/quotes.ts:212-237` (`convert`, no `holdState`) | Owner, Sales Staff |
| R2-H7 | **Faked approvals and staff ids are accepted from the till.** An online op with `offlineApprovals` naming the Manager got a 50% discount with no PIN; an op sent as `staffId` of the Manager needed no approval. NOTES.md treats the device as the trust boundary; at least refuse offline approvals on ops not marked offline. | `settleApproval` in `modules/sales/service.ts` | Cashier |
| R2-H8 | **Till sales with no payment are accepted.** `payments: []` records an open, unpaid, fulfilled sale with no customer, and the stock leaves the shelf. | `modules/sales/service.ts` (sale schema) | Cashier, Manager |
| R2-H9 | **Closed months are only locked on the till.** Customer payment, supplier bill and supplier payment dated in closed 1998-08 were all accepted and changed the statement opening balance. | `isClosed` only called at `modules/sales/service.ts:199` | Accountant |
| R2-H10 | **Two tabs receiving the same PO over-receive.** PO for 5: tab A receives 2, stale tab B receives 5; 7 go into stock and average cost with only a flag. | `modules/purchasing/service.ts:412-420` | Manager |
| R2-H11 | **Costs can be added to an approved PO without re-approval.** $5,000 freight added to an approved $20 PO; status stays Approved, gets round the Manager's $500 limit, and sets landed cost. | `modules/purchasing/service.ts:203-208` | Manager |
| R2-H12 | **One delivered unit can be returned twice.** Two exceptions for the same docket line (1 damaged + 1 refused on a 1-unit line) were accepted; completing the return added 2 to stock. Returned ≤ fulfilled isn't checked. | `modules/orders/fulfilment.ts:172-176, 198-205`, `modules/orders/returns.ts:155` | Logistics |

## New medium findings

| # | Finding | Where |
|---|---|---|
| R2-M1 | H6 cap taken when the return opens (later payment → $0 refund); the journal's return entry uses uncapped `sum(rl.refund_cents)`. | `fulfilment.ts:197`, `returns.ts:163`, `finance/journal.ts` |
| R2-M2 | Count "expected" is snapshotted at submit, not at counting; a count that would take stock negative can't be approved and says only "Not enough stock". The count page shows the counted figure with no note that later moves were kept. | `inventory/service.ts:252, 278` |
| R2-M3 | Any customer's store credit can be charged from the till by account id, and the refusal shows each account's balance (enumerable). | `sales/service.ts` store-credit block |
| R2-M4 | Till ops that can never succeed (same id with different lines, duplicate sale number, invalid date) come back as "Server error; it will retry" and stay queued forever. A training op can take a real-format number that the till will later collide with. Parallel requests from one device can 500 on `devices.last_seen_at` (`ER_CHECKREAD`, `sales/service.ts:60`). | `sales/service.ts` |
| R2-M5 | Future dates accepted: till sale at 2031-06-01 (now on the Orders list), delivery signed 2031-06-01. | `sales/service.ts`, `fulfilment.ts:179` |
| R2-M6 | Payments: a double-click records the same receipt twice; a repeated amount + reference gets no warning; overpayment is kept on account silently. | finance customer payments |
| R2-M7 | One bank line can't be matched across two orders; the workaround ("Received" on each) accepts a reused reference with no link to the bank line. | bank matching |
| R2-M8 | Supplier payment USD amount has no sanity check: 4.00 AUD paid as $9,999 posted a $9,996.40 exchange loss. | `modules/purchasing/payables.ts` |
| R2-M9 | Settings have no server-side bounds: summary hour 99, quote validity 1.5 days, decimal machine rate saved. The discount-without-approval % has no maximum (100% would switch off discount approval). | `lib/settings/defaults.ts`, `modules/identity/admin.ts:170` |
| R2-M10 | Customisation jobs are always created "approved", so the artwork → proof → customer approval flow (and `/proof/[token]`) can't be reached. | `modules/orders/checkout.ts:263` |
| R2-M11 | Impossible stock adjustment requests (shrink 50 of 3, release from an empty hold) go to the Manager; applying them fails and the approval is spent. | `inventory/service.ts:154` |
| R2-M12 | Expired lots: a count accepts a new lot already expired; earliest-expiry-first picking doesn't skip expired lots (read in code). | `sales/service.ts:438`, `checkout.ts:93` |
| R2-M13 | Labels can't tell sizes apart: barcode falls back to SKU, and imported SKUs are shared across sizes (47,174 variants, 12,857 SKUs). | labels |

## New low findings

- **R2-L1:** the approval for a free-text quote reads "Discount · $0.00" and lists at $0.00; the free-text lines and value (stored in details) aren't shown. Quote page: "1 free-text items… gives $0.00 off the list price".
- **R2-L2:** a credit note larger than its invoice is accepted with no limit or approval; a deposit-change request for $99,999 on an $83.70 order goes to Managers, and "approve a lower amount" is backwards for deposits.
- **R2-L3:** an expired quote can be "Sent again with a new link" (`quotes/[id]/page.tsx:133`); an email with an unusable link was queued.
- **R2-L4:** silent changes: price $0.333 → $0.33; 5 damaged on a 2-unit line sent as 2; −5 packages saved as 1; negative receipt quantity says "Quantities are whole numbers".
- **R2-L5:** a label can print another item's lot (`labels/page.tsx:26`).
- **R2-L6:** formatting: "$-9.99", "$9996.40", raw dates on payment, bank and statement tables, journal key "return" shown raw (Tetun "fila"), "it matches the order" on a bill with no PO.
- **R2-L7:** Tetun gaps: new store-credit, stock and free-text messages; "Back office", "version 1"; currency names; the docket print body. The customer portal (`/account`, `/checkout`, `/quote`, `/proof`) is English only although new companies default to Tetun.
- **R2-L8:** till: no receipt reprint after "Next customer"; Recent sales shows amount paid, not total; the close toast is hidden by the lock screen; session numbers unpadded; $0 sales not flagged.
- **R2-L9:** phone width 390 px: return form quantity and reason, transfer "Quantity to move" inputs sit off-screen in sideways-scrolling tables; "Order from supplier" overflows; several buttons and links under 44 px.
- **R2-L10:** approvals past their expiry still show "Approved" (the worker isn't running locally); one hydration error on the first load of `/admin/reports`.

## Round-1 medium findings re-checked

| # | Status |
|---|---|
| M1 public quote request discarded | still there |
| M2 no product create/edit | still there |
| M3 no outbox page | still there (2,087 waiting) |
| M4 approvals don't say what they're for | still there |
| M5 approve-with-changes leaves the quote stuck | still there (Send also offered at the refused amount) |
| M6 till approval lost when the popup closes | still there for cash movements; discounts now work |
| M7 till and return form at 390 px | half fixed: till cart fits; return form still scrolls sideways |
| M8 Logistics can change materials cost | still there |
| M9 shipment document moves the stage | still there |
| M10 future-dated supplier credit | still there |
| M11 credit note on an unapproved account | still there |
| M12 CN-2027-00001 | still there |
| M13 over-limit export refused, not a request | still there (code unchanged; no export big enough) |

What held this round (selection): double convert and convert of declined/expired quotes refused; portal ids and tokens; transfer over-receipt and stale tabs; a second dispatch; voiding a paid invoice; bill overpayment; drawer close variances; deactivation and role removal take effect at once; an Owner can't remove their own Owner role; journal and report CSVs match the screen; no server errors from normal use.

## Not tested in round 2

Proof approval (unreachable, R2-M10); H6 on a partly-paid order; customer-return Accept/Decline in the browser (no portal return request); tax rounding (rate is 0%); two till devices racing; escalation and expiry (worker not running); the row-limit approval path.

## Round 2 test data to clean up

- Device DEV-225 "SIM2-MANAGER till B" is still active: revoke it.
- Credit limits on companies 220 and 224 were left at $5.
- APR-26-01073 (another tester's request) was rejected by the Owner tester's probe.
- An email for expired QT-26-00136 is queued in the outbox.
- Till sale S-T148-26-000926 dated 2031 and S-T148-26-000990 (training, real-format number).
- Receipt RCPT-1998-00001, bill BILL-26-00214 and payment PAY-26-00209 dated in closed 1998-08.
- Portal buyer sim2-sales-buyer@example.com (test password kept in the scratchpad only).

Each tester's scripts and screenshots are in the session scratchpad under `roles2/<role>/`.

## Round 2 high findings: fixed (29 Nov, late)

On the same branch, not committed. Checks: type check clean, app lint 0 errors, 493 tests passed / 5 skipped (6 new: offline approval on an online sale, sale with no payment, future-dated sale, void giving store credit back, renamed catalogue line, one quote → one order), build passes. Enter in an approval note was re-tried in the browser on the test server: the request stayed pending.

| # | Fix |
|---|---|
| R2-H1 | Every decision form (approvals, customer returns, order decision, portal buyer decision ×2, proof) starts with a hidden, disabled submit button, so Enter in the note does nothing. |
| R2-H2 | `voidSale` writes a `void` store-credit entry and adds the credit back to the account. The round-1 walk-in sale S-T148-26-000003 still needs a manual correcting entry. |
| R2-H3 | The till won't open Pay when an item in the cart is over the shelf's stock (online, no overselling, not training) and says which one. Offline sales are still taken and flagged. |
| R2-H4 | A catalogue line in a quote always takes the catalogue's title and SKU; a rename is ignored. (Two catalogue items still list at $0: Bow Tie · Black and Chempro goggles. That's a catalogue fix.) |
| R2-H5 | Converting needs the latest version, and a quote number with an order can't be converted again (staff convert and customer accept). |
| R2-H6 | On terms, a held account or one the order would take over its limit makes the order wait for staff approval (Owner/Accountant notified), as in the portal. |
| R2-H7 | An offline PIN approval is refused on an op not made offline. **Not fixed:** the till still says which staff member did the sale; the server trusts the device for that (NOTES.md). Binding ops to the PIN unlock needs a design change. |
| R2-H8 | A sale with a total needs at least one payment. |
| R2-H9 | Customer invoices, credit notes, customer payments, supplier bills, supplier payments and supplier credits are refused in a closed month (`modules/finance/periods.ts`). Supplier credits can't be future-dated either (M10). |
| R2-H10 | The receive form sends what was still due when it opened; if someone received meanwhile, it's refused with "Reload and count again". |
| R2-H11 | Once a PO is approved or ordered, an extra cost before receipt needs someone who could approve the new total (Manager within limit, Owner); the estimate is updated. |
| R2-H12 | Exceptions on a docket line can't add up to more than was sent (one per item), and completing a return refuses more than the line's quantity. |

Also fixed on the way: till ops that can never succeed (same id with different lines, duplicate sale number, bad or future time) are rejected instead of retried forever (R2-M4, R2-M5); a short store-credit refusal no longer shows the balance (part of R2-M3); delivery times in the future are refused.

Still open from round 2: the medium and low findings not named above, R2-H7's staff-id trust, and the test-data clean-up list.

## Remaining findings fixed (30 Nov)

All medium and low findings from both rounds were worked through on `fix/high-severity-2026-11-29`. Nothing is committed yet. Each fix carries a `(29 Nov test, <id>)` comment.

Checks on 30 Nov:
- `tsc`: clean.
- `eslint`: 0 errors. The remaining warnings are in older storefront files.
- `vitest`: 29 files, 533 passed, 5 skipped. New suites: `till-round2`, `quotes-round2`, `inventory-round2`, `finance-round2` and `catalogue-round2`.
- Production build: passes.
- Browser pass as the Owner on the test DB: 14 admin pages load with no console or hydration errors.

### Round 1 medium

| Id | Status | What changed |
|---|---|---|
| M1 | Fixed | A public quote request is now saved as a draft quote. Its photos are stored outside `public/`, under `QUOTE_PHOTO_DIR`, which defaults to `storage/`; `storage/` is now gitignored. Staff are notified. |
| M2 | Fixed | Staff can now create and edit products, variants and prices, and archive products. |
| M3 | Fixed | Added an Outbox page with retry, linked from the dashboard and from the account menu. |
| M4 | Fixed | Approval requests now say what they are for, by item, order or quote number. |
| M5 | Fixed | "Approve with changes" keeps the same draft. Send is offered only at the approved amount. |
| M6 | Fixed | An approved till request can still be used after its popup is closed. |
| M7 | Fixed | The till and the return form fit at 390 px. |
| M8 | Fixed | The materials cost on a customisation job is hidden from roles without cost rights. |
| M9 | Fixed | Adding a document to a shipment no longer moves it to the next stage. |
| M10 | Fixed | A supplier credit can't be future-dated, and it must fall in an open period. |
| M11 | Fixed | A credit note is refused on an unapproved account. |
| M12 | Fixed (data) | CN-2027-00001 is dated 2026-11-03 in the test DB. |
| M13 | Fixed | A report export over the row limit now becomes an approval request instead of being refused. |

### Round 2 medium

| Id | Status | What changed |
|---|---|---|
| R2-M1 | Fixed | The return refund cap is taken when the return is completed, not when it opens. The journal uses the actual refund. |
| R2-M2 | Fixed | A count line snapshots "expected" when it is counted. An impossible negative result is refused. |
| R2-M3 | Fixed | Store credit at the till needs the account's phone. The refusal no longer shows the balance. |
| R2-M4 | Fixed | Till ops that can never succeed are rejected rather than retried forever. This covers an idempotency conflict, a duplicate sale number and an invalid time. |
| R2-M5 | Fixed | Future dates are refused for till sales, delivery signatures, bills, payments and credits. |
| R2-M6 | Fixed | A payment is idempotent, and a duplicate reference gets a warning. |
| R2-M7 | Fixed | One bank line can now be matched across several sales, and a reference can't be reused. |
| R2-M8 | Fixed | A supplier payment's USD amount must be within ±10% of the rate. |
| R2-M9 | Fixed | Settings have server-side bounds. The whole form is now checked before anything is saved. |
| R2-M10 | **Partly fixed** | Jobs now start at artwork, and the proof → customer approval flow works for staff. Portal checkout has no names or logo input yet, so customers can't start a customised order online. |
| R2-M11 | Fixed | An impossible adjustment request is refused before it reaches the Manager. |
| R2-M12 | Fixed | A count refuses an already-expired lot unless it is confirmed as expired. Picking is unexpired first, then no-expiry, then expired last. This is one helper (`modules/inventory/picking.ts`) used by checkout and replenishment transfers. |
| R2-M13 | Fixed | A label without a barcode prints a per-variant code (`ML000123`). The till scanner and the stock search read it back. |

### Round 2 low

- **R2-L1:** fixed. A free-text approval reads as a free-text item.
- **R2-L2:** fixed. A credit note is capped at the invoice, and deposit changes follow the rule.
- **R2-L3:** fixed. An expired quote can't be re-sent, and the email is fixed.
- **R2-L4:** fixed. Prices are checked, not silently rounded. Damaged quantity is checked against what was returned, and package counts can't be negative.
- **R2-L5:** fixed. A label prints only its own item's lot.
- **R2-L6:** fixed. Money is written "-$9.99", with thousands separators. Dates are formatted, and CSVs hold plain numbers, including the stock-history export.
- **R2-L7:** fixed. The listed Tetun gaps are filled.
- **R2-L8:** fixed. Cash session numbers are padded again, the till can reprint a receipt, and Recent sales shows the total.
- **R2-L9:** fixed. The return and transfer inputs fit at 390 px, and tap targets are 44 px at phone width.
- **R2-L10:** partly fixed. The expiry wording is fixed. Expiry itself still needs the worker running.

### Round 1 low

Fixed:
- Cash session padding.
- Formatted dates.
- Lot codes instead of ids on the order page.
- Thousands separators.
- CSV negatives.
- The bank list's waiting count and matching.
- Read-only account forms for roles that can't save them.
- The till approval API now refuses roles that don't need approval.
- The dashboard count now leaves out your own count.
- Settings are audited only when they change.
- The Owner can receive a PO they drafted.
- Pickup orders drop the delivery address, and deposit rules apply to quotes.
- The quote token no longer stays in the URL.
- The bank name matches on the pro forma and the public order page.
- The Customers menu entry and the Register page wording.
- 44 px tap targets.

Raw status keys:
- Now shown through `statusLabel()` as "Partially received", "Bank transfer" and so on, in English and Tetun.
- This covers the orders, approvals, dockets, day report, inventory, ledger, tenders, cash-session, accounting, purchasing and quotes pages.

Hydration:
- Not reproduced on 30 Nov on `/admin/purchasing/returns`, the reports pages or the PO list.
- Still to check: `settings/fulfilment` and PO detail.

Still open:
- **Test-location noise:** about 680 test locations fill every location dropdown in the test DB. This is test data, not a code fault. Clean it up, or add a filter for test locations, before a demo.
- **Free discount cap:** a discount without approval is now capped at 50% in Settings. Han should confirm that figure.
- **Accountant correction:** S-T148-26-000003 took $19.50 of store credit from no account in round 1. It needs a manual journal entry: credit 2300 Store credit, and debit 1100 Receivables or a write-off expense.
- **$0 catalogue items:** a few imported items still have no price. They need prices before go-live.
- **R2-H7, the till's staff trust:** online ops now need a signed staff token. Offline ops are accepted but flagged `staff_unverified` for review. Fully trusting offline ops needs a design decision.

### Test data cleaned (test DB only)

- Device 226 revoked.
- S-T148-26-000926 and its payments and ledger entries re-dated from 2031 to their sync time, with a note added.
- CN-2027-00001 re-dated to 2026-11-03.
- `pickup_slot_capacity` set to 5.
- Kept on purpose: the $5 limits on test companies 220 and 224, the rejected APR-26-01073, the 1998 period records and the QT-26-00136 email.
