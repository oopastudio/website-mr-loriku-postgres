# Role simulation, 1 Nov 2026

**Status (same day): fixed, except 3 and 25 (catalogue data, needs a decision) and 16 (matches the brief's numbering table). Details in NOTES.md.**

All six test accounts (Owner, Manager, Cashier, Sales Staff, Logistics, Accountant) signed in on local dev. Every back-office page was opened as each role (about 410 page loads, following links to one instance of each detail page). Then these flows were run in the browser: Sales Staff made a quote, Logistics counted stock, the Manager approved the count and opened staff, and the Cashier started a return.

No page crashed or returned a server error. The issues below are what to fix.

## High

1. **Till sales can't be returned.** `modules/sales/service.ts:364` inserts till sale lines without `fulfilled`, so it stays 0. `modules/orders/returns.ts:43` works out what's left to return as `fulfilled − returned`, which is always 0. Start a return on S-T2-26-000001 and it says "Nothing on this sale can be returned". Fix: set `fulfilled: l.quantity` on till lines and backfill the existing completed till sales.
2. **Supplier bills and customer accounts open to the wrong roles.** `purchasing/bills/page.tsx:19`, `purchasing/bills/[id]/page.tsx:20` and `accounts/page.tsx:18` let anyone with `report.view` in. That passes for every limited scope too, so:
   - the Cashier (own shift only) and Logistics can read payables, every bill and the customer accounts with receivables;
   - Sales Staff can read the bills.

   Fix: gate on `reportAccess(...).keys` including `payables` or `receivables`, plus the bill or credit permissions.
3. **Sizes and colours share one SKU, and nothing has a barcode.** There are 47,546 variants but only 12,858 different SKUs; 372 have no SKU and 0 have a barcode. For example, all 15 Swindon Polo variants are A49022. Scanning or typing a SKU at counts, quotes or the till can't pick out a size. The import needs per-variant SKUs, or barcodes.

## Medium

4. **Search results are capped, and differently in each place.** On a quote, "polo" adds 15 lines from a single product; on a count it lists 12. The rest of that product's variants (Navy/Dynasty Green L and up) can't be reached without a narrower search.
5. **Sizes sort XL before L.** This follows the import positions and shows in quotes and counts.
6. **A submitted count only reaches the dashboard.** It shows on the Manager's dashboard as "Counts to approve", but not on Approvals, and no notification is sent.
7. **"Settings" links that most roles can't open.** `/admin/settings` is Owner-only, but other pages point people there:
   - Settings › Accounting (Accountant) says the account codes are in Settings. The Accountant can't open Settings, though they're the one who needs those codes.
   - Inventory › Reorder says the look-back and days are in Settings. That is a dead end for the Manager, Cashier, Sales Staff, Logistics and Accountant.
8. **Docket links that go nowhere.** On an order page, the docket number links to `/admin/dockets/[id]`. For Sales Staff and the Accountant that page says "Not available".
9. **Two contradicting messages on returns.** Start a return as the Cashier and it shows the "Ask for approval" form and "Nothing on this sale can be returned" together. Also, the placeholder `S-26-00123` doesn't match real sale numbers like `S-T2-26-000001`.
10. **Reorder is open to everyone with `stock.view`.** The Cashier, Sales Staff and Accountant can see reorder suggestions, and the page is in their sidebar. Confirm this is intended.
11. **Logistics sees "Counts to approve"** on their dashboard, but they can't approve counts.
12. **The sidebar and page access don't match:**
    - Pages you can open but can't reach from the sidebar: Supplier bills for the Manager; Supplier returns for Sales Staff and the Accountant.
    - In the Cashier's sidebar: the Roles matrix, plus Inventory counts, transfers and replenishment.

## Low and wording

13. Plurals: "1 sales" (My sales today) and "1 payments" (Transfers waiting).
14. "All clear" says "no approvals, late deliveries, unmatched bank lines or stock problems" for every role, the Cashier included.
15. The attention row "Being prepared · Tenders · 1 due within 7 days" doesn't say what it is. Something like "Tender due within 7 days" would.
16. Document numbers are padded differently:
    - 5 digits: QT-26-00001, ORD-26-00001
    - 4 digits: CNT-26-0001, PO-26-0001, TND-26-0001
    - 6 digits: S-T2-26-000001
17. Date formats are mixed: a quote shows "Valid until 2026-11-15", while elsewhere it's "1 Nov 2026".
18. Phone numbers show as `+67077000000`, unformatted.
19. On a count, the column "In system" becomes "Expected" after submitting. Once approved, it doesn't say who approved.
20. A count submitted by Logistics says "Another Manager or the Owner approves it".
21. The staff page button reads "Deactivate Test" (first name only).
22. Status pills are lower case: draft, open, submitted, completed, paid.
23. After saving a quote, the page stays scrolled to the edit form at the bottom, so the "Draft saved" message is off screen.
24. For the Cashier, Sales Staff and Logistics, Reports sits alone under a "Finance" group.
25. 1,351 products have no category (data).

## Not covered

- The till app, the storefront and the Tetun text.
- Phone layouts for each role.
- The Accountant's write flows: bills, bank matching, closing a period.
- Owner-only settings.

On the dev server only, Next restarted itself once for memory during the crawl.

## Left in the dev database

- Quote QT-26-00001 (Sales Staff).
- Count CNT-26-0001, approved: +7 Swindon Polo Navy/White M at Dili.
- New sessions and audit entries for every test account.
- The seed script ran once more as a side effect; it leaves existing data alone.
