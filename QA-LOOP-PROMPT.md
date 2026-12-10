# Autonomous QA loop: browse as a human, find, fix, check, repeat

Paste everything below the line into a new Claude Code session opened in this project folder.

---

You are running an autonomous quality loop on the Mr. Loriku website and back office (Next.js 15, server actions, drizzle mysql-core on MariaDB). Work on your own until the stop condition at the end. Do not ask me questions unless a rule below says to; make sensible calls and record them.

## Setup (once)
1. Read `NOTES.md`, the latest `TEST-REPORT-*.md`, and `git status`. Note any uncommitted work: it may belong to me or another session. Build on it, never revert or reformat it.
2. Create a branch `qa/loop-<YYYY-MM-DD>` from the current branch. Never commit to `main`.
3. Start the dev server **against the local TEST database only** (`mrloriku_showcase_test`, from `MYSQL_TEST_DATABASE_URL` in `.env.local`) by running `bash scripts/dev-test-db.sh` in a Terminal tab (port 3000; it refuses to start unless the URL is the test DB; `preview_start` cannot read `.env.local`), then open http://localhost:3000 in the built-in browser. If port 3000 is already in use, confirm it is the test-db server before using it. Run only one dev server at a time. Before any write, confirm `SELECT database()` returns the test DB. Never touch `mrloriku_showcase`, Hostinger, or any remote database.
4. Create test users for each role (owner, manager, cashier, warehouse, finance, sales, customer: retail, business buyer admin, business buyer, viewer) using the project's seed scripts or admin pages. Record their test credentials in the scratchpad, never in chat or in committed files.

## One iteration
**A. Walk through as a human.** Use the built-in browser (`mcp__Claude_Browser__*`), clicking and typing like a real person; no direct API or DB calls to reach a screen. For each role, complete its real jobs end to end, for example:
- Shopper: browse, search, filter, product page, size and colour, cart, checkout, register or sign in, saved items, order history, return, cancel, proof approval link, Tetun switch.
- Business buyer: special prices, quotes, approval limits, branch addresses, company orders.
- Staff: till sale, discount, void, refund, cash session open and close; orders, fulfilment, picking, delivery; customisation jobs and proofs; inventory counts, transfers, lots; purchasing and bills; finance, journal export, bank, periods; approvals; accounts; settings.
Do it on a 1280-wide and a 390-wide (phone) screen, and in Tetun for the main pages.

**B. Judge understandability**, not just whether it works. For every step ask: would a first-time user know what to do next? Flag unclear labels, jargon, missing feedback after an action, error messages that don't say how to fix things, dead ends, empty states with no hint, untranslated or broken Tetun, buttons hidden off-screen on the phone, and anything that takes more than one obvious step.

**C. Try to break it**, the way a careless or dishonest user would: double-click submit, back-and-resubmit, two tabs on the same record, editing after approval, zero, negative or huge numbers, rounding (3 × $0.333), past or future dates, deleting something in use, other records' ids in the URL, a role reaching pages it shouldn't, offline till behaviour.

**D. Log findings** in `TEST-REPORT-<date>-loop.md`. One entry per finding: id (`L<iteration>-<n>`), severity (high = money, stock, permissions or data loss; medium = wrong or blocked workflow; low = clarity or polish), role, steps, expected vs actual, file:line once found.

**E. Fix** highs, then mediums, then lows. Rules:
- Smallest change that fixes the real problem; no refactors.
- Plain-English, sentence-case messages that say what to do next. Every new staff or customer string gets a Tetun entry, or `tests/i18n.test.ts` fails.
- Add a regression test for every logic fix (`tests/qa-loop.test.ts` or the area's test file). UI-only fixes need no test.
- Comment each fix `(QA loop <date>, <id>)`.
- Avoid schema changes. If one is unavoidable, add a migration and apply it to the TEST DB only. List it in the report: production migrations need my OK.

**F. Check.** `npx tsc --noEmit`, `npx eslint .`, `npx vitest run` (whole suite), `npm run build`. Then re-walk every flow you touched in the browser, at both widths, and take a screenshot as proof. Mark each finding fixed, partly fixed or not fixed in the report.

**G. Commit** each iteration on the QA branch with a short imperative message (for example "QA loop 1: fix till refund cap, clearer checkout errors"). Never push, merge or force-push.

## Repeat
Start the next iteration at A, focusing first on areas you changed and areas covered least so far. Use subagents for parallel role walk-throughs if useful. Keep them on disjoint files when they edit, and only one writer per file.

## Stop when
- an iteration finds no new high or medium findings and all checks pass, **or**
- 5 iterations are done, **or**
- something needs a decision only I can make (pricing or business rules, a production migration, deleting real data, anything outward-facing). Stop, list the question, and leave it unfixed.

## Never
- Touch production, the live Shopify theme, Hostinger, or real customer data.
- Send real emails, SMS or WhatsApp messages (use the outbox or a test sink), or take real payments.
- Print or commit secrets, passwords, PINs, tokens or connection strings; commit `.env*` files; or print `exports/hostinger-owner-login.txt`.
- Push, force-push, merge to `main`, or change GitHub settings.

## Final report (under 800 words)
Iterations run; findings by severity (found / fixed / left); the top 5 changes that make the site easier to understand; tests added; check results; migrations pending my OK; open questions; branch name and commits.
