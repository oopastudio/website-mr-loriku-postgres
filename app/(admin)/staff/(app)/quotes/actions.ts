'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { quotes } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError } from '@/modules/approvals/service';
import { applyApprovedAmount, convertQuote, createQuote, QuoteError, requestQuoteApproval, reviseQuote, sendQuote, type QuoteInput, type QuoteLineInput } from '@/modules/orders/quotes';
import { InventoryError } from '@/modules/inventory/service';
import { OrderError } from '@/modules/orders/checkout';
import { MONEY_INPUT_ERROR, moneyCents } from '@/lib/money-input';

// Server actions for quotes. The module checks quote.create and writes the audit rows; errors come back
// as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: (r: unknown) => string, extra?: (r: unknown) => Record<string, string>): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok: typeof ok === 'function' ? ok(r) : ok, ...(extra ? extra(r) : {}) });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof QuoteError || e instanceof OrderError || e instanceof InventoryError || e instanceof ApprovalError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

/** The whole quote from the editor form: rows are numbered row_0, row_1, … */
function quoteInput(f: FormData): QuoteInput {
  const rows = f.getAll('row').map(String);
  const companyId = str(f, 'companyId') ? int(f, 'companyId') : null;
  const sameAccount = !f.has('savedCompany') || str(f, 'savedCompany') === String(companyId ?? '');
  const lines = rows.map((i) => {
    const qty = int(f, `qty_${i}`);
    const variantId = str(f, `variant_${i}`) ? int(f, `variant_${i}`) : null;
    // Blank means "the account's price" only on a catalogue line; a free-text line with no price was saved at
    // $0, so it is refused with the line named (QA loop 2026-12-03, B4-6)
    const price = variantId == null && str(f, `price_${i}`) === '' ? NaN : cents(f, `price_${i}`);
    // Where a catalogue line's price came from: a price staff typed is kept; one Find filled in, or a blank
    // one, takes the account's price; a saved price is kept unless the account changed (QA loop 2026-12-03, SO3-6)
    const shown = f.has(`found_${i}`) ? str(f, `found_${i}`) : f.has(`saved_${i}`) ? str(f, `saved_${i}`) : null;
    const priceFrom: QuoteLineInput['priceFrom'] = variantId == null ? undefined
      : str(f, `price_${i}`) === '' ? 'auto'
      : shown == null ? undefined
      : moneyCents(shown) !== price ? 'typed'
      : f.has(`found_${i}`) ? 'auto'
      : sameAccount ? 'typed' : undefined;
    return {
      variantId, title: str(f, `title_${i}`), sku: str(f, `sku_${i}`) || null,
      quantity: qty, unitPriceCents: price, priceFrom, service: str(f, `service_${i}`) || null, note: str(f, `note_${i}`) || null,
    };
  }).filter((l) => l.title && (l.quantity > 0 || !l.variantId)); // a free-text line without a quantity is reported, not dropped (QA loop 2026-12-03, O2-14)
  const discountCents = str(f, 'discount') ? cents(f, 'discount') : 0;
  const depositDueCents = str(f, 'deposit') ? cents(f, 'deposit') : undefined;
  if (Number.isNaN(discountCents) || Number.isNaN(depositDueCents)) throw new QuoteError(MONEY_INPUT_ERROR); // (QA loop 2026-12-03, SO3-1)
  return {
    companyId, customerName: str(f, 'customerName') || undefined, customerPhone: str(f, 'customerPhone') || undefined, customerEmail: str(f, 'customerEmail') || undefined, lines,
    termsDays: str(f, 'termsDays') ? int(f, 'termsDays') : null, validUntil: str(f, 'validUntil') || undefined, discountCents, depositDueCents, // blank: the deposit rule (29 Nov test, low)
    note: str(f, 'note'), // was inside the comment above, so the note to the customer was never saved (QA loop 2026-12-03, L1)
  };
}

const quote = (id: number) => `/staff/quotes/${id}`;

/** The new-quote form carries a key, so a double-click saves one draft (QA loop 2026-12-03, L1 O-2). */
export async function createQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  // A save error comes back with the same search, so the found lines are there for the typed values (QA loop 2026-12-03, O2-6)
  const find = str(f, 'find');
  await run(find ? `/staff/quotes/new?${new URLSearchParams({ find })}` : '/staff/quotes/new', 'Draft saved. Send it when it’s ready.', () => createQuote(actor, quoteInput(f), { idempotencyKey: str(f, 'key') || undefined }), (r) => quote((r as { id: number }).id));
}

export async function reviseQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  const wasSent = str(f, 'status') !== 'draft';
  // Lines whose saved price changed to the new account's price are named, so it isn't a silent change (QA loop 2026-12-03, SO3-6)
  const said = (r: unknown) => {
    const lines = (r as { repriced?: string[] }).repriced ?? [];
    // Moved to no account: the old account's prices go back to the shop price, and say so (QA loop 2026-12-03, B4-3)
    if (lines.length && !str(f, 'companyId')) return `${wasSent ? 'New version saved as a draft.' : 'Draft saved.'} ${lines.join(', ')}: now at the shop price, because the draft order has no account now. To keep another price, type it and save again.`;
    if (lines.length) return `${wasSent ? 'New version saved as a draft.' : 'Draft saved.'} ${lines.join(', ')}: now at the account’s price, because the account changed. To keep another price, type it and save again.`;
    return wasSent ? 'New version saved as a draft. Send it to replace the old link.' : 'Draft saved.';
  };
  await run(quote(id), said, () => reviseQuote(actor, id, quoteInput(f)), (r) => quote((r as { id: number }).id));
}

/** The customer link goes to the page in a short-lived cookie, not the URL, so the token stays out of the
 *  browser history (29 Nov test, low). */
const linkCookie = (id: number) => `quote_link_${id}`; // read by quotes/[id]/page.tsx

export async function sendQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  await run(quote(id), 'Sent. Copy the link now: it is shown only once.', async () => {
    const r = await sendQuote(actor, id);
    (await cookies()).set(linkCookie(id), r.path, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: quote(id), maxAge: 300 });
    return r;
  });
}

export async function convertQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  const fulfilment = str(f, 'fulfilment') === 'delivery' ? 'delivery' : 'pickup';
  // A stale tab's Create order on a quote that is already an order goes to that order, not an error (QA loop 2026-12-03, O2-12)
  const made = await withOrg(async (tx) => {
    const [q] = await tx.select({ number: quotes.number }).from(quotes).where(eq(quotes.id, id));
    if (!q) return null;
    const [o] = await tx.select({ id: orders.id, number: orders.number }).from(quotes).innerJoin(orders, eq(orders.id, quotes.orderId)).where(eq(quotes.number, q.number)).limit(1);
    return o ?? null;
  }, actor.organisationId);
  if (made) redirect(`/staff/orders/${made.id}?${new URLSearchParams({ ok: `This draft order is already order ${made.number}.` })}`);
  await run(quote(id), 'Order created from the draft order.', () => convertQuote(actor, id, { fulfilment, deliveryAddress: str(f, 'deliveryAddress'), clientPo: str(f, 'clientPo') }, { idempotencyKey: str(f, 'key') || undefined }), (r) => `/staff/orders/${(r as { id: number }).id}`);
}

/** Asks a Manager to approve what this version gives away (its discount and prices under list). */
export async function requestQuoteApprovalAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  await run(quote(id), 'Approval requested. A Manager has been notified; send the draft order once it is approved.', () => requestQuoteApproval(actor, id, { reason: str(f, 'reason'), note: str(f, 'note') }, { idempotencyKey: str(f, 'key') || undefined })); // (QA loop 2026-12-03, SO3-2)
}

/** "Approve with changes": lowers the draft's discount to what the Manager approved (29 Nov test, M5). */
export async function applyApprovedAmountAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  await run(quote(id), 'The discount now matches the approved amount. Send the draft order when it’s ready.', () => applyApprovedAmount(actor, id));
}
