# Role simulation, 3 Nov 2026

**Status: fixed on 3 Nov 2026 (commits 72cbafa to ed2693e), except where noted under "Not fixed" below.** The 1 Nov report is in git history (commit 55ea383).

How this was run:
- **Pages:** every back-office page was opened as each of the six roles on local dev, 370 page loads in all, with the sidebar checked against what each role can open. Spot checks at phone width (390) for the Cashier and Logistics.
- **Processes:** each role's processes were run end to end on staging through the services: till, returns, voids, quotes, orders, deliveries, counts, transfers, purchasing, bills, returns to supplier, finance and staff. Each role also tried actions it shouldn't be able to do.
- **Code:** permissions were compared across the matrix, the pages, the actions and the services.

**What works:** no page crashed, and every sidebar link opens for its role. These behaved as the matrix says:
- the approval engine, including self-approval refused and "approve with changes";
- the Manager's purchase-order limit, and which roles the Manager can create;
- counts, transfers and stock movements for returns to supplier;
- the three-way bill check and period close;
- deposit approvals.

Every email queued uses a valid template, and nothing is queued for WhatsApp or SMS. Archived products are hidden from the storefront.

## High: money or stock goes wrong

1. **A voided till sale can still be returned, so the money is refunded twice.** The stock is also put back twice. `modules/orders/returns.ts:39-58` never checks whether the order is cancelled or already refunded.
2. **A sale can be voided after a return, refunding and restocking a second time.** `modules/sales/service.ts:420-439` refunds every payment and restocks every lot, ignoring what was already returned.
3. **Return refunds aren't recorded in the cash session, so the drawer comes up short.** `returns.ts:154` inserts the refund without `cashSessionId`. Exchange top-ups also get no session (`customer-returns/actions.ts:62`).
4. **The accounting journal misstates voids and returns.** A sale and its void net to $0, but the journal posted $31.40 of sales.
   - Void refunds have the status `refunded`, and the journal only counts `captured` payments.
   - Returns never reverse sales or cost of goods sold (`modules/finance/journal.ts:51-85`).
   - Exchange payments are posted to the bank account.
5. **Orders on account are counted as revenue twice.** The till section of the journal includes every order channel (portal, staff, exchange), and the invoice for the same order is journaled again (`journal.ts:51-54`, `:125-128`).
6. **A quote's discount is lost when it becomes an order.** The order total is correct, but the lines carry no discount. The delivery invoice, which is built from the lines, then charges full price (`modules/orders/quotes.ts:181,189` and `fulfilment.ts:63`). Converted quotes are also saved with the channel "portal".
7. **Returns opened from a delivery exception refund $0.** The customer is then sent an email saying their refund was $0.00 (`fulfilment.ts:188`, where the return is saved without the refund amount).

## High: a role can do more than the matrix allows

8. **Report CSV export ignores `data.export`.** Every role with any report scope can download CSVs, and the Accountant's row limit is skipped (`reports/export/route.ts:17-20`). The matrix gives export to the Owner, and to the Accountant up to a row limit.
9. **Reports show costs to roles without `cost.view`:**
   - the Cashier and Sales Staff see gross profit;
   - Sales Staff see a cost column;
   - Logistics see stock value at cost (`reports/page.tsx:44,77,137`, and the matching CSVs);
   - Sales Staff and Logistics see customisation job costs (`customisation/page.tsx:58`, `[id]/page.tsx:129`).
10. **The `customer.view_contact` rule is never applied.** Logistics (allowed only the delivery address and phone) see customer emails on orders, and the Accountant (no grant) sees full contact details through Sales (`orders/[id]/page.tsx:183`). On an order, Logistics also see prices and payments.
11. **Sales Staff can discount or price below list on quotes with no approval.** A 50%-off quote was sent and converted (`quotes.ts:46-63`). The matrix puts discounts and price overrides through approval for Sales Staff.

## Medium: a flow that can't be finished, or routed to the wrong person

12. **Logistics can't adjust stock.** The matrix says it becomes an approval request, but the service throws and no request is created (`modules/inventory/service.ts:137`). The page still says "Approval requests arrive with the till (M3)".
13. **The Cashier can start a return but can't complete it.** Completing needs `order.manage` (`returns.ts:113`).
14. **Return approvals carry no amount,** so the Manager approves without seeing the value (`customer-returns/actions.ts:51`).
15. **Till approvals aren't tied to the shift,** so they don't expire when it closes (`api/v1/till/approvals/route.ts:40`).
16. **The till's Void button is only shown to roles allowed to void outright.** So the Cashier and Sales Staff can't request a void (`Till.tsx:690`).
17. **The Accountant's export approval requests reach the wrong people.**
    - They go to Managers, who get a 404 when they open one.
    - A second Accountant can approve them (`approvals/service.ts:106,123`).
    - Above the row limit, the stock history export refuses instead of offering an approval request.
18. **Replenishment run by Logistics half-completes.** It creates the transfer, fails on `po.draft`, and leaves the transfer behind (`purchasing/transfers.ts:183-205`).
19. **Purchase orders above the Manager's limit still count as theirs to approve** in Approvals, the badge and the dashboard.
20. **Closed categories are still offered and accepted.** A product could be moved into PPE › Foot › Gumboots after it was closed (`catalogue/service.ts:19-22`, `inventory/queries.ts:25`). The Categories page doesn't show which categories are closed.
21. **Links that lead to "Not available":**
    - Logistics: tender links on shipments.
    - Sales Staff, Logistics and Cashier: the company link on an order.
    - Logistics and Accountant: customer-return links on orders and dockets.
    - Sales Staff and Logistics: credit-note links on returns to supplier.
22. **Credit notes accept a future date,** which takes the start of next year's number series (`customers/service.ts:152`).
23. **"Products without a category: 3" on the dashboard** counts the 3 archived non-products.
24. **Someone with two roles that each have a limited grant gets only one of them** (`lib/permissions/index.ts:44`).

## Low

25. Matrix entries that nothing uses:
    - `inbox.view_all` and `inbox.reply` (left over from WhatsApp; still seeded and shown on Roles);
    - `product.price.edit` (there is no price-edit screen);
    - `customer.export`.
    Logistics' "deliveries" report scope matches no report.
26. The Cashier's "own shift" report scope actually shows their own sales over any date range.
27. Reorder suggestions are open to Sales Staff and the Accountant, but neither can act on them.
28. A supplier credit is accepted in any currency, with no check against the value of the return to supplier.
29. Left over from the 1 Nov fixes:
    - raw `2026-11-03` dates on reports, insights, accounts and bills;
    - unformatted phone numbers in four lists;
    - Finance › Accounting export still sends the Accountant to Settings.
30. Wording:
    - role names show in English even when the page language is Tetun;
    - most page text is hard-coded English, not through `t()`;
    - the menu says "Deliveries" but the page says "Delivery dockets";
    - approvals show money without a thousands separator;
    - cash session numbers aren't padded (CS-T51-261103-1).
31. A cash session opened on 1 Nov is still open on 3 Nov, and nothing warns about it.

## Not fixed

- **30, page text:** most back-office text is hard-coded English rather than going through `t()`. Translating it is a job of its own. Role names, the menu and the dashboard do follow the staff language.
- **25, `product.price.edit` and `customer.export`:** kept in the matrix, because the brief describes a price-edit screen and a customer export that aren't built yet. The inbox permissions were removed (migration 0012).
- **18, replenishment:** it now checks both permissions before creating anything, rather than running in one transaction, because `withOrg` can't be nested.

## Not covered

- Accounting sync to Xero (needs a live connection).
- Portal customer flows (buyer approval, store credit), tenders, shipments and customisation jobs, except through the pages.
- Offline till approvals, and Tetun text in the browser.

Test rows created on staging are all prefixed `SIM`.
