'use server';

import { redirect } from 'next/navigation';
import { requireStaff } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { withOrg } from '@/lib/db/client';
import { ApprovalError, requestApproval } from '@/modules/approvals/service';
import { concession, convertQuote, createQuote, QuoteError, reviseQuote, sendQuote, type QuoteInput } from '@/modules/orders/quotes';
import { quotes } from '@/modules/orders/schema';
import { eq } from 'drizzle-orm';
import { InventoryError } from '@/modules/inventory/service';
import { OrderError } from '@/modules/orders/checkout';

// Server actions for quotes. The module checks quote.create and writes the audit rows; errors come back
// as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (cents). */
const cents = (f: FormData, k: string) => { const v = Number(str(f, k).replace(/[,\s$]/g, '') || 0); return Number.isFinite(v) ? Math.round(v * 100) : NaN; };
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string, fn: () => Promise<unknown>, next?: (r: unknown) => string, extra?: (r: unknown) => Record<string, string>): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok, ...(extra ? extra(r) : {}) });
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
  const lines = rows.map((i) => {
    const qty = int(f, `qty_${i}`);
    const price = cents(f, `price_${i}`);
    return {
      variantId: str(f, `variant_${i}`) ? int(f, `variant_${i}`) : null, title: str(f, `title_${i}`), sku: str(f, `sku_${i}`) || null,
      quantity: qty, unitPriceCents: price, service: str(f, `service_${i}`) || null, note: str(f, `note_${i}`) || null,
    };
  }).filter((l) => l.title && l.quantity > 0);
  const companyId = str(f, 'companyId') ? int(f, 'companyId') : null;
  return {
    companyId, customerName: str(f, 'customerName') || undefined, customerPhone: str(f, 'customerPhone') || undefined, customerEmail: str(f, 'customerEmail') || undefined, lines,
    termsDays: str(f, 'termsDays') ? int(f, 'termsDays') : null, validUntil: str(f, 'validUntil') || undefined, discountCents: str(f, 'discount') ? cents(f, 'discount') : 0, depositDueCents: str(f, 'deposit') ? cents(f, 'deposit') : 0, note: str(f, 'note'),
  };
}

const quote = (id: number) => `/admin/quotes/${id}`;

export async function createQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/quotes/new', 'Draft saved. Send it when it’s ready.', () => createQuote(actor, quoteInput(f)), (r) => quote((r as { id: number }).id));
}

export async function reviseQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  const wasSent = str(f, 'status') !== 'draft';
  await run(quote(id), wasSent ? 'New version saved as a draft. Send it to replace the old link.' : 'Draft saved.', () => reviseQuote(actor, id, quoteInput(f)), (r) => quote((r as { id: number }).id));
}

export async function sendQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  await run(quote(id), 'Sent. Copy the link now: it is shown only once.', () => sendQuote(actor, id), undefined, (r) => ({ link: (r as { path: string }).path }));
}

export async function convertQuoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  const fulfilment = str(f, 'fulfilment') === 'delivery' ? 'delivery' : 'pickup';
  await run(quote(id), 'Order created from the quote.', () => convertQuote(actor, id, { fulfilment, deliveryAddress: str(f, 'deliveryAddress'), clientPo: str(f, 'clientPo') }), (r) => `/admin/orders/${(r as { id: number }).id}`);
}

/** Asks a Manager to approve what this version gives away (its discount and prices under list). */
export async function requestQuoteApprovalAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'quoteId');
  await run(quote(id), 'Approval requested. A Manager has been notified; send the quote once it is approved.', () => withOrg(async (tx) => {
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, id));
    if (!q || q.status !== 'draft') throw new QuoteError('Only a draft needs approval.');
    const given = await concession(tx, q);
    return requestApproval(tx, actor, { type: 'discount', refType: 'quote', refId: String(q.id), amountCents: given.total, details: { number: `${q.number} version ${q.version}`, discountCents: given.discount, belowListCents: given.below }, reason: str(f, 'reason'), note: str(f, 'note'), locationId: null });
  }, actor.organisationId));
}
