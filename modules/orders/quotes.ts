// Quotes (spec section 12 "Quotes"): built by Sales Staff, Manager or Owner (quote.create), sent as a
// link by email, accepted online. Each change makes a new version of the same number; only the latest
// sent version can be accepted, until it expires. Accepting turns it into an order at the quoted prices.
// A discount or a price under list from someone whose role needs approval is approved before the first send.

import { and, asc, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { writeAudit } from '@/lib/audit';
import { auditEvents } from '@/lib/audit/schema';
import { idempotent } from '@/lib/idempotency';
import { affectedRows, currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { MONEY_MAX_CENTS, QUANTITY_MAX } from '@/lib/money-input';

const QUOTE_MAX_CENTS = 10 * MONEY_MAX_CENTS; // $10,000,000.00 (QA loop 2026-12-03, B5-2)
import { randomToken, sha256 } from '@/lib/crypto';
import { decide, requirePermission, type Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { consumeApproval, notify, requestApproval, staffWithRoles } from '@/modules/approvals/service';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { customerAccounts, priceListItems } from '@/modules/portal/schema';
import { specialsForBuyer } from '@/modules/portal/special-prices';
import { balanceOf, holdState } from '@/modules/customers/service';
import { stockItems } from '@/modules/inventory/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { settings } from '@/modules/platform/schema';
import { normalisePhone } from '@/modules/portal/auth';
import { settingNumber } from '@/modules/purchasing/service';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { commitOrder, depositFor } from './checkout';
import { portalLocationId } from './pricing';
import { recordLanguage } from './storefront';
import { quoteLines, quotes, type Quote } from './schema';

export class QuoteError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new QuoteError(m); };

/** `priceFrom` (QA loop 2026-12-03, SO3-6): 'typed' is a price staff chose and is kept; 'auto' (filled in by Find,
 *  or left blank) takes the account's price, else the shop price; unset, a line at the shop price takes the
 *  account's price and is listed in `repriced`. */
export type QuoteLineInput = { variantId?: number | null; title: string; sku?: string | null; quantity: number; unitPriceCents: number; priceFrom?: 'typed' | 'auto'; service?: string | null; note?: string | null };
export type QuoteInput = {
  companyId?: number | null; accountId?: number | null; customerName?: string; customerPhone?: string; customerEmail?: string;
  lines: QuoteLineInput[];
  termsDays?: number | null; validUntil?: string; discountCents?: number; depositDueCents?: number; note?: string;
};

function check(input: QuoteInput) {
  const lines = input.lines.filter((l) => l.title.trim() && l.quantity > 0);
  // Say what is wrong: a line with no quantity, a negative or unreadable price (QA loop 2026-12-03, O2-14)
  if (!lines.length) fail(input.lines.some((l) => l.title.trim() && l.variantId == null) ? 'Set a quantity for each line you want on the quote.' : 'Add at least one line.');
  if (lines.some((l) => !Number.isInteger(l.quantity))) fail('Quantities are whole numbers.');
  if (lines.some((l) => l.quantity > QUANTITY_MAX)) fail('A line can have up to 100,000. Check the quantity.'); // (QA loop 2026-12-03, B5-2)
  // The message names the line (QA loop 2026-12-03, SO3-21)
  const unreadable = lines.find((l) => !Number.isInteger(l.unitPriceCents));
  if (unreadable) fail(`${unreadable.title.trim()}: enter the price as an amount up to $1,000,000.00, like 12.50.`); // (QA loop 2026-12-03, B5-2)
  const negative = lines.find((l) => l.unitPriceCents < 0);
  if (negative) fail(`${negative.title.trim()}: a price can’t be negative. Enter 0 for a free line.`);
  if (!input.companyId && !input.customerName?.trim()) fail('Choose an account or enter the customer’s name.');
  if (input.customerPhone && !normalisePhone(input.customerPhone)) fail('Enter a phone number like 7723 4567.');
  if (input.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail.trim())) fail('Enter an email address like name@example.com.');
  if (input.validUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(input.validUntil) || input.validUntil < diliDay())) fail('The quote must be valid until today or later.');
  return lines;
}

/** What an account pays for catalogue items, per variant: its special price, else its price list, when lower than
 *  the shop price; and the shop price. The quote editor fills lines with it and the server prices lines left at
 *  the shop price with it, so a quote for a company gets the company's price (QA loop 2026-12-03, S2-1). */
export async function accountPrices(tx: Tx, companyId: number | null | undefined, lines: { variantId?: number | null; quantity: number }[]) {
  const out = new Map<number, { shop: number; own: number | null }>();
  const ids = [...new Set(lines.map((l) => l.variantId).filter((v): v is number => v != null))];
  if (!ids.length) return out;
  const vs = await tx.select({ id: variants.id, productId: variants.productId, priceCents: variants.priceCents, price: variants.price }).from(variants).where(inArray(variants.id, ids));
  const [c] = companyId ? await tx.select({ type: companies.type, priceListId: companies.priceListId }).from(companies).where(eq(companies.id, companyId)) : [];
  const specials = c ? await specialsForBuyer(tx, { accountType: c.type, companyId: companyId! }, vs.map((v) => v.productId)) : new Map<number, number>();
  const breaks = c?.priceListId ? await tx.select().from(priceListItems).where(and(eq(priceListItems.priceListId, c.priceListId), inArray(priceListItems.variantId, ids))).orderBy(desc(priceListItems.minQty)) : [];
  for (const v of vs) {
    const shop = v.priceCents ?? Math.round(Number(v.price) * 100);
    const qty = Math.max(1, ...lines.filter((l) => l.variantId === v.id).map((l) => l.quantity));
    const sp = specials.get(v.productId);
    const b = breaks.find((x) => x.variantId === v.id && qty >= x.minQty);
    const own = sp != null && sp < shop ? sp : b && b.priceCents < shop ? b.priceCents : null;
    out.set(v.id, { shop, own });
  }
  return out;
}

type Author = { organisationId: number; staffId: number; lowerDeposit: boolean };
const authorOf = (actor: Actor): Author => ({ organisationId: actor.organisationId, staffId: actor.staffId, lowerDeposit: decide(actor, 'deposit.change').outcome === 'allow' });

/** Writes a version: a new row, or (`replaceId`) the unsent draft's own row edited in place, so an approval
 *  asked for on the draft still points at it (29 Nov test, M5). */
async function writeVersion(tx: Tx, by: Author, number: string, version: number, input: QuoteInput, replaceId?: number, prevCompanyId?: number | null) {
  const lines = check(input);
  const repriced: string[] = [];
  const ids = [...new Set(lines.map((l) => l.variantId).filter((v): v is number => v != null))];
  if (ids.length) {
    const rows = await tx.select({ id: variants.id, title: variants.title, sku: variants.sku, product: products.title }).from(variants).innerJoin(products, eq(products.id, variants.productId)).where(inArray(variants.id, ids));
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const l of lines) {
      if (l.variantId == null) continue;
      const r = byId.get(l.variantId) ?? fail('A line points at an item that isn’t in the catalogue. Pick it again.');
      l.title = r.title && r.title !== 'Default Title' ? `${r.product} · ${r.title}` : r.product;
      l.sku = r.sku ?? null;
    }
    // A line left at the shop price gets the account's special or price-list price (QA loop 2026-12-03, S2-1),
    // but a price staff typed is kept, and a change they didn't type is reported (QA loop 2026-12-03, SO3-6)
    const own = await accountPrices(tx, input.companyId, lines);
    // A saved line at the old account's own price goes to the new account's price, or the shop price when it
    // has none or there is no account now, and is named too (QA loop 2026-12-03, B4-3)
    const moved = prevCompanyId != null && prevCompanyId !== (input.companyId ?? null);
    const old = moved ? await accountPrices(tx, prevCompanyId, lines) : new Map<number, { shop: number; own: number | null }>();
    for (const l of lines) {
      const p = l.variantId != null ? own.get(l.variantId) : undefined;
      if (!p || l.priceFrom === 'typed') continue;
      const was = l.variantId != null ? old.get(l.variantId)?.own : null;
      if (l.priceFrom === 'auto') l.unitPriceCents = p.own ?? p.shop;
      else if (was != null && l.unitPriceCents === was) { const to = p.own ?? p.shop; if (to !== l.unitPriceCents) { l.unitPriceCents = to; repriced.push(l.title); } }
      else if (p.own != null && l.unitPriceCents === p.shop) { l.unitPriceCents = p.own; repriced.push(l.title); }
    }
  }
  const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
  // The totals are stored in int columns; a bigger quote crashed the page (QA loop 2026-12-03, B5-2)
  if (subtotal > QUOTE_MAX_CENTS) fail('The quote comes to more than $10,000,000.00. Check the quantities and prices.');
  const discount = Math.round(input.discountCents ?? 0);
  if (discount < 0) fail('The discount can’t be negative. Leave it blank for no discount.'); // (QA loop 2026-12-03, SO3-21)
  if (discount > subtotal) fail(`The discount can’t be more than the quote’s subtotal of $${(subtotal / 100).toFixed(2)}. Enter a smaller discount.`);
  if ((input.depositDueCents ?? 0) > subtotal - discount) fail('The deposit can’t be more than the quote.');
  // A negative deposit was saved as $0 without a word (QA loop 2026-12-03, B4-5)
  if (input.depositDueCents != null && !(Number.isSafeInteger(input.depositDueCents) && input.depositDueCents >= 0)) fail('The deposit can’t be negative. Leave it blank to use the deposit rule.');
  const [c] = input.companyId ? await tx.select().from(companies).where(eq(companies.id, input.companyId)) : [];
  if (input.termsDays && input.companyId) {
    if (!c || c.creditLimitCents <= 0) fail('This account has no payment terms; quote it as pay on order.');
  }
  // Paid by bank transfer: the deposit rule portal checkout uses is the default, and the least someone
  // without deposit.change can set (29 Nov test, low: deposits on quotes were free-form)
  let deposit = Math.max(0, Math.round(input.depositDueCents ?? 0));
  if (!input.termsDays) {
    const [acct] = !c && input.accountId ? await tx.select({ type: customerAccounts.type }).from(customerAccounts).where(eq(customerAccounts.id, input.accountId)) : [];
    const rule = await depositFor(tx, c?.type ?? acct?.type ?? 'individual', subtotal - discount);
    if (input.depositDueCents == null) deposit = rule.cents;
    else if (deposit < rule.cents && !by.lowerDeposit) fail(`The deposit rule asks for at least $${(rule.cents / 100).toFixed(2)} on this quote. Leave the deposit blank to use it, or ask a Manager to set a lower one.`);
  }
  const validUntil = input.validUntil ?? addDays(diliDay(), await settingNumber(tx, 'quote_valid_days', 14));
  const values = {
    companyId: input.companyId ?? null, accountId: input.accountId ?? null, customerName: input.customerName?.trim() || null,
    customerPhone: input.customerPhone ? normalisePhone(input.customerPhone) : null, customerEmail: input.customerEmail?.trim().toLowerCase() || null, validUntil, termsDays: input.termsDays ?? null, subtotalCents: subtotal, discountCents: discount, totalCents: subtotal - discount,
    depositDueCents: deposit, note: input.note?.trim() || null,
  };
  let quoteId = replaceId ?? 0;
  if (replaceId) {
    await tx.update(quotes).set(values).where(eq(quotes.id, replaceId));
    await tx.delete(quoteLines).where(eq(quoteLines.quoteId, replaceId));
  } else {
    [{ id: quoteId }] = await tx.insert(quotes).values({ organisationId: by.organisationId, number, version, ...values, accessToken: sha256(randomToken()), createdBy: by.staffId }).$returningId();
  }
  const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId));
  await tx.insert(quoteLines).values(lines.map((l, i) => ({ organisationId: by.organisationId, quoteId: q.id, position: i + 1, variantId: l.variantId ?? null, title: l.title.trim(), sku: l.sku ?? null, quantity: l.quantity, unitPriceCents: l.unitPriceCents, service: l.service ?? null, note: l.note?.trim() || null })));
  return Object.assign(q, { repriced });
}

export async function createQuote(actor: Actor, input: QuoteInput, opts: { idempotencyKey?: string } = {}) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const write = async () => {
      const { number } = await allocate(tx, actor.organisationId, 'quote');
      const q = await writeVersion(tx, authorOf(actor), number, 1, input);
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.create', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { number, total: q.totalCents } });
      return q;
    };
    // The form's key makes a double-click save one draft; the second click gets the first one back (QA loop 2026-12-03, L1 O-2)
    if (!opts.idempotencyKey) return write();
    return (await idempotent(tx, actor.organisationId, 'quote.create', opts.idempotencyKey, input, write)).result;
  }, actor.organisationId);
}

/** A change makes the next version; the old versions stay as they were sent. */
export async function reviseQuote(actor: Actor, quoteId: number, input: QuoteInput) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q) return fail('Quote not found.');
    const [latest] = await tx.select().from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (['accepted', 'converted'].includes(latest.status)) fail('This quote was accepted; it can’t change now.');
    // An unsent draft is edited in place and keeps its id, so its approval request still applies (29 Nov test, M5)
    if (latest.status === 'draft') return writeVersion(tx, authorOf(actor), q.number, latest.version, input, latest.id, latest.companyId);
    const v = await writeVersion(tx, authorOf(actor), q.number, latest.version + 1, input, undefined, latest.companyId);
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.revise', actorStaffId: actor.staffId, entityType: 'quote', entityId: v.id, after: { number: q.number, version: v.version, total: v.totalCents } });
    return v;
  }, actor.organisationId);
}

/** What a version gives away: its discount, and any catalogue line priced under its list price.
 *  `custom` is the value of free-text lines: they have no list price to check, so like custom items on the
 *  till they go through sale.custom_item approval (29 Nov test, H9: a catalogue item typed as free text at $1). */
export async function concession(tx: Tx, q: Quote) {
  const lines = await tx.select({ variantId: quoteLines.variantId, quantity: quoteLines.quantity, unit: quoteLines.unitPriceCents, list: sql<number | null>`coalesce(${variants.priceCents}, round(${variants.price} * 100))`.mapWith(Number) })
    .from(quoteLines).leftJoin(variants, eq(variants.id, quoteLines.variantId)).where(eq(quoteLines.quoteId, q.id));
  // The account's special price is already approved: only going under it gives something away (QA loop 2026-12-03, S2-1)
  const own = await accountPrices(tx, q.companyId, lines);
  const below = lines.reduce((n, l) => n + (l.variantId != null && l.list != null ? Math.max(0, (own.get(l.variantId)?.own ?? l.list) - l.unit) * l.quantity : 0), 0);
  const custom = lines.reduce((n, l) => n + (l.variantId == null ? l.unit * l.quantity : 0), 0);
  const customLines = lines.filter((l) => l.variantId == null).length;
  return { discount: q.discountCents, below, custom, customLines, total: q.discountCents + below };
}

/** Whether this person needs a Manager's approval to send a version: discounts and prices under list go
 *  through approval for Sales Staff (matrix discount.apply and sale.custom_item). */
export function needsApproval(actor: Actor, c: { discount: number; below: number; customLines?: number }) {
  return (c.discount > 0 && decide(actor, 'discount.apply').outcome !== 'allow')
    || ((c.below > 0 || (c.customLines ?? 0) > 0) && decide(actor, 'sale.custom_item').outcome !== 'allow');
}

/** The latest approval request for this version (one per version: a new version needs a new approval). */
export async function quoteApproval(tx: Tx, q: Quote, staffId: number) {
  const [r] = await tx.select().from(approvalRequests).where(and(eq(approvalRequests.type, 'discount'), eq(approvalRequests.refType, 'quote'), eq(approvalRequests.refId, String(q.id)), eq(approvalRequests.requestedBy, staffId)))
    .orderBy(desc(approvalRequests.id)).limit(1);
  return r ?? null;
}

/** What the lines are, for telling whether a draft still is the quote that was approved: items, quantities and
 *  services, and free-text prices (they have no list price). The discount and catalogue prices may change as long
 *  as what the quote gives away stays within the approved amount (29 Nov test, M5). */
export async function quoteContentKey(tx: Tx, quoteId: number) {
  const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)).orderBy(asc(quoteLines.position));
  return sha256(JSON.stringify(lines.map((l) => [l.variantId ?? `text:${l.title}`, l.quantity, l.service ?? '', l.variantId == null ? l.unitPriceCents : null])));
}

export type QuoteApprovalState = 'none' | 'pending' | 'ready' | 'short' | 'changed' | 'expired' | 'rejected' | 'cancelled' | 'completed';

/** Where this person's approval for a draft stands. `short`: a Manager approved less than the quote now gives
 *  away, and applying the approved amount fixes it; `changed`: the lines changed after the request. */
export async function quoteApprovalState(tx: Tx, q: Quote, staffId: number, given?: Awaited<ReturnType<typeof concession>>) {
  const request = await quoteApproval(tx, q, staffId);
  const g = given ?? await concession(tx, q);
  const out = (state: QuoteApprovalState) => ({ state, request, given: g, approvedCents: request?.approvedAmountCents ?? null });
  if (!request) return out('none');
  if (request.status === 'pending') return out('pending');
  if (request.status !== 'approved' && request.status !== 'approved_with_changes') return out(request.status as QuoteApprovalState);
  if (request.expiresAt && request.expiresAt.getTime() < Date.now()) return out('expired');
  const key = (request.details as { contentKey?: string } | null)?.contentKey;
  if (key && key !== await quoteContentKey(tx, q.id)) return out('changed');
  if (request.approvedAmountCents != null && g.total > request.approvedAmountCents) return out('short');
  return out('ready');
}

/** Asks a Manager to approve what this draft gives away; the request records the lines it was asked for. */
export async function requestQuoteApproval(actor: Actor, quoteId: number, input: { reason: string; note?: string }, opts: { idempotencyKey?: string } = {}) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const ask = async () => {
      const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId));
      if (!q || q.status !== 'draft') return fail('Only a draft needs approval.');
      const given = await concession(tx, q);
      return requestApproval(tx, actor, {
        type: 'discount', refType: 'quote', refId: String(q.id), amountCents: given.total, reason: input.reason, note: input.note, locationId: null,
        details: { number: `${q.number} version ${q.version}`, quoteId: q.id, discountCents: given.discount, belowListCents: given.below, freeTextLines: given.customLines, freeTextCents: given.custom, subtotalCents: q.subtotalCents, contentKey: await quoteContentKey(tx, q.id) },
      });
    };
    // The form's key makes a double-click ask once; the second click gets the first request back (QA loop 2026-12-03, SO3-2)
    if (!opts.idempotencyKey) return ask();
    return (await idempotent(tx, actor.organisationId, 'quote.approval', opts.idempotencyKey, { quoteId, ...input }, ask)).result;
  }, actor.organisationId);
}

/** "Approve with changes": the Manager approved less off than asked. Lowers the draft's discount to fit, in
 *  place, so the same approval then lets it be sent (29 Nov test, M5). */
export async function applyApprovedAmount(actor: Actor, quoteId: number) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q || q.status !== 'draft') return fail('Only a draft can change to the approved amount.');
    const st = await quoteApprovalState(tx, q, actor.staffId);
    if (st.state === 'ready') return fail('The quote is already within what was approved. Send it.');
    if (st.state !== 'short' || st.approvedCents == null) return fail('There is no approved amount to apply. Ask for approval first.');
    const over = st.given.total - st.approvedCents;
    if (over > q.discountCents) fail(`The approved amount is $${(st.approvedCents / 100).toFixed(2)} off, but the prices under list alone give more. Raise those prices instead.`);
    const discountCents = q.discountCents - over;
    await tx.update(quotes).set({ discountCents, totalCents: q.subtotalCents - discountCents }).where(eq(quotes.id, q.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.apply_approved', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, before: { discountCents: q.discountCents }, after: { discountCents, approval: st.request?.number } });
    return { discountCents };
  }, actor.organisationId);
}

/** Sends the latest version as a link by email; returns the link path (the token is shown once). */
export async function sendQuote(actor: Actor, quoteId: number) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q) return fail('Quote not found.');
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (latest.id !== q.id) fail('Send the latest version.');
    if (!['draft', 'sent'].includes(q.status)) fail(`This quote is ${q.status}.`);
    // A link the customer can't use isn't sent (29 Nov round 2, R2-L3)
    if (q.validUntil < diliDay()) fail(`This quote expired on ${q.validUntil}. Revise it first.`);
    // The first send of a version spends the approval for what it gives away
    const given = await concession(tx, q);
    if (q.status === 'draft' && needsApproval(actor, given)) {
      const st = await quoteApprovalState(tx, q, actor.staffId, given);
      if (st.state === 'pending') fail('A Manager hasn’t decided on this quote yet. Send it once it is approved.');
      if (st.state === 'short') fail(`A Manager approved $${((st.approvedCents ?? 0) / 100).toFixed(2)} off the list price, not $${(given.total / 100).toFixed(2)}. Apply the approved amount, then send.`);
      if (st.state === 'changed') fail('The quote changed after it was approved. Ask for approval again.');
      if (st.state === 'expired') fail('That approval expired. Ask again.');
      if (st.state !== 'ready') fail(given.total > 0
        ? `This quote gives $${(given.total / 100).toFixed(2)} off the list price, which needs a Manager’s approval. Ask for one first.`
        : `This quote has free-text items, which need a Manager’s approval. Ask for one first.`);
      await consumeApproval(tx, actor.organisationId, st.request!.id, { type: 'discount', refType: 'quote', refId: String(q.id), amountCents: given.total, staffId: actor.staffId });
    }
    const token = randomToken();
    await tx.update(quotes).set({ status: 'sent', sentAt: new Date(), accessToken: sha256(token) }).where(eq(quotes.id, q.id));
    const [c] = q.companyId ? await tx.select().from(companies).where(eq(companies.id, q.companyId)) : [];
    const to = q.customerEmail ?? c?.email ?? null;
    const path = `/quote/${token}`;
    if (to) await enqueue(tx, actor.organisationId, 'email.send', { to, template: 'quote_sent', params: { number: q.number, version: q.version, total: (q.totalCents / 100).toFixed(2), validUntil: q.validUntil, link: path } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.send', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { to } });
    return { path };
  }, actor.organisationId);
}

/** The quote behind a link, with its lines and whether it can still be accepted. */
export async function quoteByToken(token: string) {
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token)));
    if (!q) return null;
    const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.position));
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    const expired = q.validUntil < diliDay();
    // An account's quote says who it is for, as a request quote does (QA loop 2026-12-03, SO3-26)
    const [c] = q.companyId ? await tx.select({ name: companies.name }).from(companies).where(eq(companies.id, q.companyId)) : [];
    return { quote: q, companyName: c?.name ?? null, lines, superseded: latest.id !== q.id, expired, acceptable: q.status === 'sent' && latest.id === q.id && !expired, language: await recordLanguage(tx, q) };
  });
}

/** The order a quote link already became, for a second click of Accept (QA loop 2026-12-03, SO3-22). */
export async function orderFromQuoteLink(token: string) {
  return withOrg(async (tx) => {
    const [q] = await tx.select({ status: quotes.status, orderId: quotes.orderId }).from(quotes).where(eq(quotes.accessToken, sha256(token)));
    if (q?.status !== 'converted' || !q.orderId) return null;
    const [o] = await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, q.orderId));
    return o ?? null;
  });
}

/** The customer accepts from the link: the quote becomes an order at the quoted prices. `signedIn` is the customer accepting while signed in: the order goes on their account, so it shows in
 *  /account (QA loop 2026-12-03, SO3-4). A company's quote is linked only for someone of that company. */
export async function acceptQuote(token: string, input: { name: string; phone?: string; email?: string; fulfilment: 'pickup' | 'delivery'; deliveryAddress?: string; clientPo?: string }, signedIn?: { accountId: number; companyId: number | null } | null) {
  if (!input.name.trim()) fail('Enter your name.');
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) fail('Enter an email address like name@example.com.');
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token))).for('update');
    if (!q) return fail('This link isn’t valid.');
    const [latest] = await tx.select({ id: quotes.id }).from(quotes).where(eq(quotes.number, q.number)).orderBy(desc(quotes.version)).limit(1);
    if (latest.id !== q.id) fail('There is a newer version of this quote. Open the latest link.');
    if (q.status !== 'sent') fail(`This quote is ${q.status}.`);
    if (q.validUntil < diliDay()) fail(`This quote expired on ${q.validUntil}. Ask us for a new one.`);
    if (input.fulfilment === 'delivery' && !input.deliveryAddress?.trim()) fail('Enter the delivery address.');
    // A company quote goes on a signed-in buyer of that company (QA loop 2026-12-03, SO3-4). A quote with no
    // account goes on the signed-in customer only when its email or phone is theirs; anyone else who opens the
    // link and accepts leaves the order unlinked, not on their own account (QA loop 2026-12-03, B4-4)
    let accountId = q.accountId ?? (signedIn && q.companyId && q.companyId === signedIn.companyId ? signedIn.accountId : null);
    if (!accountId && signedIn && !q.companyId && (q.customerEmail || q.customerPhone)) {
      const [me] = await tx.select({ email: customerAccounts.email, phone: customerAccounts.phone }).from(customerAccounts).where(eq(customerAccounts.id, signedIn.accountId));
      if (me && ((q.customerEmail && me.email?.toLowerCase() === q.customerEmail.toLowerCase()) || (q.customerPhone && me.phone === q.customerPhone))) accountId = signedIn.accountId;
    }
    const order = await convert(tx, { ...q, accountId }, { name: input.name.trim(), phone: input.phone ? normalisePhone(input.phone) : null, email: input.email?.trim().toLowerCase() || null, fulfilment: input.fulfilment, deliveryAddress: input.deliveryAddress?.trim() || null, clientPo: input.clientPo?.trim() || null });
    await tx.update(quotes).set({ status: 'converted', decidedAt: new Date(), orderId: order.id }).where(eq(quotes.id, q.id));
    await notify(tx, q.organisationId, [q.createdBy], { type: 'quote.accepted', title: `${q.number} accepted: order ${order.number}`, href: `/staff/orders/${order.id}`, refType: 'order', refId: order.id });
    await writeAudit(tx, { organisationId: q.organisationId, action: 'quote.accept', entityType: 'quote', entityId: q.id, after: { order: order.number, by: input.name.trim() } });
    return order;
  });
}

export async function declineQuote(token: string, note?: string) {
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.accessToken, sha256(token))).for('update');
    if (!q || q.status !== 'sent') return fail('This quote can’t be declined now.');
    await tx.update(quotes).set({ status: 'declined', decidedAt: new Date(), note: note ? `${q.note ? `${q.note}\n` : ''}Declined: ${note}` : q.note }).where(eq(quotes.id, q.id));
    await notify(tx, q.organisationId, [q.createdBy], { type: 'quote.declined', title: `${q.number} was declined`, body: note, href: `/staff/quotes/${q.id}`, refType: 'quote', refId: q.id });
    await writeAudit(tx, { organisationId: q.organisationId, action: 'quote.decline', entityType: 'quote', entityId: q.id, after: { note } });
  });
}

/** Staff convert a quote the customer accepted by phone or in person. */
export async function convertQuote(actor: Actor, quoteId: number, input: { fulfilment: 'pickup' | 'delivery'; deliveryAddress?: string; clientPo?: string }, opts: { idempotencyKey?: string } = {}) {
  requirePermission(actor, 'quote.create');
  return withOrg(async (tx) => {
    // A second click of Create order gets the order the first one made, not an error (QA loop 2026-12-03, L1 O-11)
    if (opts.idempotencyKey) return (await idempotent(tx, actor.organisationId, 'quote.convert', opts.idempotencyKey, { quoteId, ...input }, () => convertIn(tx, actor, quoteId, input))).result;
    return convertIn(tx, actor, quoteId, input);
  }, actor.organisationId);
}

async function convertIn(tx: Tx, actor: Actor, quoteId: number, input: { fulfilment: 'pickup' | 'delivery'; deliveryAddress?: string; clientPo?: string }) {
  {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q || !['sent', 'accepted'].includes(q.status)) return fail('Only a sent quote can be converted.');
    if (q.validUntil < diliDay()) fail(`This quote expired on ${q.validUntil}. Revise it first.`);
    const order = await convert(tx, q, { name: q.customerName ?? '', phone: q.customerPhone, email: q.customerEmail, fulfilment: input.fulfilment, deliveryAddress: input.deliveryAddress?.trim() || null, clientPo: input.clientPo?.trim() || null }, actor.staffId);
    await tx.update(quotes).set({ status: 'converted', decidedAt: new Date(), orderId: order.id }).where(eq(quotes.id, q.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'quote.convert', actorStaffId: actor.staffId, entityType: 'quote', entityId: q.id, after: { order: order.number } });
    return order;
  }
}

async function convert(tx: Tx, q: Quote, who: { name: string; phone: string | null; email: string | null; fulfilment: 'pickup' | 'delivery'; deliveryAddress: string | null; clientPo: string | null }, staffId: number | null = null) {
  // One quote number makes one order, from its latest version (29 Nov round 2)
  const versions = await tx.select({ id: quotes.id, version: quotes.version, status: quotes.status, orderId: quotes.orderId }).from(quotes).where(eq(quotes.number, q.number)).for('update');
  if (versions.some((v) => v.id !== q.id && (v.status === 'converted' || v.orderId))) fail(`${q.number} is already an order.`);
  if (versions.some((v) => v.version > q.version)) fail('There is a newer version of this quote. Convert the latest one.');
  const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.position));
  const [c] = q.companyId ? await tx.select().from(companies).where(eq(companies.id, q.companyId)) : [];
  const locationId = await portalLocationId(tx);
  const { number } = await allocate(tx, q.organisationId, 'order');
  const terms = !!q.termsDays && !!c;
  // On terms, a held account or one this order would take over its limit waits for the Owner or Accountant, as in the portal
  let approval: 'none' | 'staff' = 'none';
  if (terms) {
    const hold = await holdState(tx, c);
    const over = c.creditLimitCents > 0 && (await balanceOf(tx, c.id)) + q.totalCents > c.creditLimitCents;
    if (c.onHold || hold.held || over) approval = 'staff';
  }
  const [{ id: orderId }] = await tx.insert(orders).values({
    organisationId: q.organisationId, clientId: randomUUID(), number, channel: 'staff', locationId, staffId, customerName: who.name || c?.name || null, customerPhone: who.phone ?? c?.phone ?? null, customerEmail: who.email ?? q.customerEmail ?? c?.email ?? null,
    accountId: q.accountId, companyId: q.companyId, quoteId: q.id, clientPo: who.clientPo, paymentMethod: terms ? 'terms' : 'bank_transfer', fulfilment: who.fulfilment, deliveryAddress: who.fulfilment === 'delivery' ? who.deliveryAddress : null, // a pickup keeps no address (29 Nov test, low)
    depositDueCents: q.depositDueCents, subtotalCents: q.subtotalCents, discountCents: q.discountCents, totalCents: q.totalCents, approval, createdAt: new Date(),
  }).$returningId();
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  const variantIds = lines.map((l) => l.variantId).filter((x): x is number => x != null);
  const sis = variantIds.length ? await tx.select().from(stockItems).where(sql`${stockItems.variantId} in (${sql.join(variantIds.map((v) => sql`${v}`), sql`, `)})`) : [];
  // The quote's discount is spread over the lines by value, the last line taking the rounding, so the lines add up
  // to the order total (invoices and returns are built from the lines)
  let left = q.discountCents;
  await tx.insert(orderLines).values(lines.map((l, i) => {
    const si = sis.find((s) => s.variantId === l.variantId);
    const gross = l.quantity * l.unitPriceCents;
    const share = i === lines.length - 1 ? left : Math.min(left, Math.round((q.discountCents * gross) / Math.max(1, q.subtotalCents)));
    left -= share;
    return { organisationId: q.organisationId, orderId: order.id, position: l.position, variantId: l.variantId, stockItemId: si?.tracked ? si.id : null, title: l.title, sku: l.sku, quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: share, totalCents: gross - share, costCents: (si?.avgCostCents ?? 0) * l.quantity, service: l.service };
  }));
  if (approval === 'none') await commitOrder(tx, order, staffId);
  else await notify(tx, q.organisationId, await staffWithRoles(tx, ['owner', 'accountant'], locationId), { type: 'order.credit_hold', title: `${number} waits: ${c!.name} is on credit hold or over its limit`, href: `/staff/orders/${order.id}`, refType: 'order', refId: order.id });
  if (!terms) await tx.insert(payments).values({ organisationId: q.organisationId, orderId: order.id, method: 'bank_transfer', kind: q.depositDueCents ? 'deposit' : 'payment', amountCents: q.depositDueCents || q.totalCents, status: 'awaiting', reference: number, staffId, createdAt: new Date() });
  if (order.customerEmail) await enqueue(tx, q.organisationId, 'email.send', { to: order.customerEmail, template: 'order_received', params: { number, total: (q.totalCents / 100).toFixed(2), method: order.paymentMethod, deposit: (q.depositDueCents / 100).toFixed(2) } });
  return order;
}

/** Daily: sent quotes past their date become expired. */
export async function expireQuotes(tx: Tx, today = diliDay()) {
  return affectedRows(await tx.update(quotes).set({ status: 'expired' }).where(and(eq(quotes.status, 'sent'), lt(quotes.validUntil, today))));
}

// ---- Quote requests from the website ----

/** Everything after this line in a quote's note is for staff only: the customer's page doesn't show it
 *  (QA loop 2026-12-03, S2-5). */
export const STAFF_NOTE_MARK = '--- For staff only, not shown to the customer ---';
const LEGACY_REQUEST_NOTE = 'Request from the website.';
/** The part of a quote's note the customer sees. */
export function customerNote(note: string | null | undefined) {
  if (!note) return null;
  if (note.startsWith(LEGACY_REQUEST_NOTE)) return null; // requests saved before the mark: all staff text
  return note.split(STAFF_NOTE_MARK)[0].trim() || null;
}

export type WebQuoteRequest = {
  name: string; email: string; phone?: string; organisation?: string; notes?: string;
  /** The request as the customer wrote it (the builder's item list as text). */
  body: string;
  items: { title: string; quantity: number; note?: string | null }[];
};

/** A quote request from the website (29 Nov test, M1). It becomes a draft quote, with $0 free-text lines for
 *  the items and the request as its note, for Sales to price and send. Sales Staff and Managers are notified and
 *  the shop's address gets an email. The draft is filed under the first Owner, as a quote needs a staff author. */
export async function createQuoteRequest(input: WebQuoteRequest) {
  const organisationId = currentOrgId();
  return withOrg(async (tx) => {
    const owners = await staffWithRoles(tx, ['owner']);
    if (!owners.length) throw new Error('No active Owner to file quote requests under');
    const name = input.name.trim().slice(0, 150) || input.email.trim();
    const phone = input.phone?.trim() && normalisePhone(input.phone) ? input.phone.trim() : undefined;
    const lines = input.items.filter((i) => i.title.trim()).slice(0, 100).map((i) => ({ variantId: null, title: i.title.trim().slice(0, 480), quantity: Math.max(1, Math.min(1_000_000, Math.trunc(i.quantity) || 1)), unitPriceCents: 0, note: i.note?.trim().slice(0, 1000) || null }));
    const note = [
      STAFF_NOTE_MARK, // the request and the instruction are for staff (QA loop 2026-12-03, S2-5)
      'Request from the website. Price the lines (or swap them for catalogue items) before sending.',
      input.organisation?.trim() && `Organisation: ${input.organisation.trim()}`,
      input.phone?.trim() && !phone && `Phone as typed: ${input.phone.trim()}`,
      input.notes?.trim() && `Notes: ${input.notes.trim()}`,
      '', input.body.trim(),
    ].filter((x) => x !== undefined && x !== false && x !== null).join('\n').slice(0, 20000);
    const { number } = await allocate(tx, organisationId, 'quote');
    const q = await writeVersion(tx, { organisationId, staffId: Math.min(...owners), lowerDeposit: false }, number, 1, {
      customerName: input.organisation?.trim() ? `${name} (${input.organisation.trim().slice(0, 40)})` : name, customerPhone: phone, customerEmail: input.email.trim(),
      lines: lines.length ? lines : [{ variantId: null, title: 'Items in the request (see the note)', quantity: 1, unitPriceCents: 0 }], note,
    });
    await notify(tx, organisationId, await staffWithRoles(tx, ['sales_staff', 'manager']), { type: 'quote.requested', title: `Quote request ${number} from ${name}`, body: input.organisation?.trim() || undefined, href: `/staff/quotes/${q.id}`, refType: 'quote', refId: q.id });
    const [contact] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'document_contact'));
    const shop = String(contact?.value ?? '').match(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/)?.[0] ?? 'owner';
    await enqueue(tx, organisationId, 'email.send', { to: shop, template: 'quote_request', params: { number, name, email: input.email.trim(), phone: input.phone?.trim() || '', organisation: input.organisation?.trim() || '', request: input.body.trim().slice(0, 5000), link: `/staff/quotes/${q.id}` } });
    await writeAudit(tx, { organisationId, action: 'quote.request', entityType: 'quote', entityId: q.id, after: { number, email: input.email.trim(), lines: lines.length } });
    return { number, id: q.id };
  }, organisationId);
}

// ---- Getting back to a quote (Han, 3 Dec 2026) ----

/** The reply to "Find my quote", whether or not a quote matched, so the page doesn't say which emails we know
 *  (Han, 3 Dec 2026: recover a quote link by email). */
export const RESEND_REPLY = 'If we have a quote for that email, we’ve sent the link.';
const RESEND_LIMITS = { perEmail: 3, perIp: 10, windowMs: 60 * 60_000 }; // (Han, 3 Dec 2026: rate-limited)

/** A new link for a quote. Only the hash of a link is stored, so the old one can't be sent again: a new one
 *  replaces it, and the link in an earlier email stops working (Han, 3 Dec 2026). */
async function freshLink(tx: Tx, quoteId: number) {
  const token = randomToken();
  await tx.update(quotes).set({ accessToken: sha256(token) }).where(eq(quotes.id, quoteId));
  return `/quote/${token}`;
}

/** The latest version of each quote number among `rows` that a customer may open (not a draft). */
function latestShown<T extends { number: string; version: number; status: string }>(rows: T[]) {
  const by = new Map<string, T>();
  for (const r of rows) if (r.status !== 'draft' && (by.get(r.number)?.version ?? 0) < r.version) by.set(r.number, r);
  return [...by.values()];
}

/** "Find my quote" (Han, 3 Dec 2026): emails a fresh link for each open quote (sent, not expired, latest
 *  version) whose email, or whose company's email, is `email`, narrowed to one number when given. Returns
 *  RESEND_REPLY either way; only the count of emails queued differs, for tests. Rate-limited per email and per
 *  connection, counted in the audit log. */
export async function resendQuoteLinks(emailInput: string, numberInput?: string | null, ctx: { ip?: string | null } = {}) {
  const email = emailInput.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) fail('Enter an email address like name@example.com.');
  const number = numberInput?.trim().toUpperCase() || null;
  const organisationId = currentOrgId();
  const key = sha256(`quote-link:${email}`).slice(0, 40); // the audit row keeps a hash, not the address
  return withOrg(async (tx) => {
    const since = new Date(Date.now() - RESEND_LIMITS.windowMs);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(auditEvents).where(and(eq(auditEvents.action, 'quote.link_resend'), eq(auditEvents.entityType, 'quote_link'), eq(auditEvents.entityId, key), gt(auditEvents.createdAt, since)));
    if (n >= RESEND_LIMITS.perEmail) fail('You’ve asked for this email several times. Check your inbox and spam folder, or wait an hour and try again.');
    if (ctx.ip) {
      const [{ m }] = await tx.select({ m: sql<number>`count(*)`.mapWith(Number) }).from(auditEvents).where(and(eq(auditEvents.action, 'quote.link_resend'), eq(auditEvents.ip, ctx.ip), gt(auditEvents.createdAt, since)));
      if (m >= RESEND_LIMITS.perIp) fail('Too many requests from this connection. Wait an hour and try again, or WhatsApp us.');
    }
    const rows = await tx.select({ q: quotes, companyEmail: companies.email }).from(quotes).leftJoin(companies, eq(companies.id, quotes.companyId))
      .where(and(sql`(lower(${quotes.customerEmail}) = ${email} or lower(${companies.email}) = ${email})`, number ? eq(quotes.number, number) : undefined));
    // Only the latest version of a number, and only one a customer can still accept
    const all = await (rows.length ? tx.select({ number: quotes.number, version: quotes.version }).from(quotes).where(inArray(quotes.number, [...new Set(rows.map((r) => r.q.number))])) : Promise.resolve([]));
    const newest = new Map<string, number>();
    for (const r of all) newest.set(r.number, Math.max(newest.get(r.number) ?? 0, r.version));
    const open = rows.map((r) => r.q).filter((q) => q.status === 'sent' && q.validUntil >= diliDay() && newest.get(q.number) === q.version).slice(0, 5);
    for (const q of open) {
      const link = await freshLink(tx, q.id);
      await enqueue(tx, organisationId, 'email.send', { to: email, template: 'quote_sent', params: { number: q.number, version: q.version, total: (q.totalCents / 100).toFixed(2), validUntil: q.validUntil, link } });
    }
    await writeAudit(tx, { organisationId, action: 'quote.link_resend', entityType: 'quote_link', entityId: key, after: { sent: open.map((q) => q.number), number }, ip: ctx.ip ?? null });
    return { message: RESEND_REPLY, sent: open.length };
  }, organisationId);
}

type QuoteOwner = { accountId: number; email: string | null; companyId: number | null };
/** Whether a signed-in customer may open a quote: it is on their account, on their company (company users),
 *  or sent to their email (Han, 3 Dec 2026). */
const ownsQuote = (q: { accountId: number | null; companyId: number | null; customerEmail: string | null }, who: QuoteOwner) =>
  q.accountId === who.accountId || (who.companyId != null && q.companyId === who.companyId) || (!!who.email && q.customerEmail?.toLowerCase() === who.email.toLowerCase());

/** A signed-in customer's quotes for /account: the latest sent version of each (Han, 3 Dec 2026). */
export async function customerQuotes(who: QuoteOwner) {
  return withOrg(async (tx) => {
    const conds = [eq(quotes.accountId, who.accountId)];
    if (who.companyId != null) conds.push(eq(quotes.companyId, who.companyId));
    if (who.email) conds.push(sql`lower(${quotes.customerEmail}) = ${who.email.toLowerCase()}`);
    const mine = await tx.select({ number: quotes.number }).from(quotes).where(sql.join(conds.map((c) => sql`(${c})`), sql` or `));
    if (!mine.length) return [];
    const rows = await tx.select().from(quotes).where(inArray(quotes.number, [...new Set(mine.map((r) => r.number))]));
    const today = diliDay();
    return latestShown(rows.filter((q) => ownsQuote(q, who)))
      .sort((a, b) => b.id - a.id).slice(0, 50)
      .map((q) => ({ id: q.id, number: q.number, version: q.version, totalCents: q.totalCents, validUntil: q.validUntil, sentAt: q.sentAt, status: q.status === 'sent' && q.validUntil < today ? 'expired' : q.status }));
  });
}

/** Opens one of a signed-in customer's quotes from /account: makes a fresh link and returns its path. The
 *  link in the email stops working, as only one link is kept per quote (Han, 3 Dec 2026). */
export async function openQuoteLink(who: QuoteOwner, quoteId: number) {
  return withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for('update');
    if (!q || q.status === 'draft' || !ownsQuote(q, who)) return fail('We couldn’t find that quote on your account.');
    const path = await freshLink(tx, q.id);
    await writeAudit(tx, { organisationId: q.organisationId, action: 'quote.link_open', entityType: 'quote', entityId: q.id, after: { account: who.accountId } });
    return { path };
  });
}
