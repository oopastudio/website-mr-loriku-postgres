'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { clientIp, requireStaff } from '@/lib/auth/staff';
import { money } from '@/lib/format';
import { can, PermissionDenied } from '@/lib/permissions';
import { AccountsError, applyAccountCredit, createCompany, createCreditNote, createInvoice, recordCustomerPayment, releaseHold, setCompanyCredit, updateCompany, voidInvoice } from '@/modules/customers/service';
import { InventoryError } from '@/modules/inventory/service';
import { FxError, setCurrencyEnabled, setRate } from '@/modules/platform/fx';
import { acceptVariance, applyCredit, cancelRts, createBill, createRts, creditRts, recordSupplierPayment, sendRts, voidBill, RTS_REASONS } from '@/modules/purchasing/payables';
import { addExtraCost, cancelPo, closePo, createPo, createSupplier, decidePo, EXTRA_TYPES, markOrdered, PurchasingError, receivePo, REJECT_REASONS, setPoLine, type PoLineInput, setSupplierItem, submitPo, updateSupplier } from '@/modules/purchasing/service';
import { acceptSuggestion, dismissSuggestion, recalculate } from '@/modules/purchasing/reorder';
import { purchaseOrders, reorderSuggestions, returnsToSupplier, transfers } from '@/modules/purchasing/schema';
import { browsePoItems, type PoPickRow } from './data';
import { cancelTransfer, createFromSuggestions, createTransfer, markReady, receiveTransfer, setStockRule, shipTransfer, type Suggestion } from '@/modules/purchasing/transfers';
import { MONEY_INPUT_ERROR, moneyCents } from '@/lib/money-input';

// Server actions for purchasing, transfers, accounts and exchange rates. Every one re-checks the
// permission in the module it calls; errors come back as ?error= on the page.

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => (str(f, k) === '' ? null : Number(str(f, k)));
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
/** "12.50" → 1250 (minor units). */
const cents = (f: FormData, k: string) => moneyCents(str(f, k)); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
/** Refuses an amount the shared reader couldn't read, instead of saving NaN (QA loop 2026-12-03, SO3-1). */
const readable = <T extends number | null>(v: T): T => { if (typeof v === 'number' && Number.isNaN(v)) throw new PurchasingError(MONEY_INPUT_ERROR); return v; };
const back = (path: string, p: Record<string, string>) => `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(p)}`;

async function run(path: string, ok: string | ((r: unknown) => string), fn: () => Promise<unknown>, next?: (r: unknown) => string): Promise<never> {
  let target: string;
  try {
    const r = await fn();
    target = back(next ? next(r) : path, { ok: typeof ok === 'function' ? ok(r) : ok });
  } catch (e) {
    if (e instanceof PermissionDenied) target = back(path, { error: 'not_allowed' });
    else if (e instanceof PurchasingError || e instanceof AccountsError || e instanceof FxError || e instanceof InventoryError) target = back(path, { error: e.message });
    else throw e;
  }
  redirect(target);
}

/** A second click after the first one worked: when the record is already where the click takes it, the click
 *  succeeds with the same message instead of a red error (QA loop 2026-12-03, O2-8). */
async function orAlready<T>(fn: () => Promise<T>, now: () => Promise<string | undefined>, target: string): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PurchasingError && (await now()) === target) return null;
    throw e;
  }
}
const poStatus = (orgId: number, id: number) => () => withOrg(async (tx) => (await tx.select({ s: purchaseOrders.status }).from(purchaseOrders).where(eq(purchaseOrders.id, id)))[0]?.s, orgId);
const rtsStatus = (orgId: number, id: number) => () => withOrg(async (tx) => (await tx.select({ s: returnsToSupplier.status }).from(returnsToSupplier).where(eq(returnsToSupplier.id, id)))[0]?.s, orgId);
const transferStatus = (orgId: number, id: number) => () => withOrg(async (tx) => (await tx.select({ s: transfers.status }).from(transfers).where(eq(transfers.id, id)))[0]?.s, orgId);
const suggestionStatus = (orgId: number, id: number) => () => withOrg(async (tx) => (await tx.select({ s: reorderSuggestions.status }).from(reorderSuggestions).where(eq(reorderSuggestions.id, id)))[0]?.s, orgId);

// ---- Suppliers ----

const supplierInput = (f: FormData) => ({ name: str(f, 'name'), country: str(f, 'country'), phone: str(f, 'phone'), email: str(f, 'email'), defaultCurrency: str(f, 'currency') || 'USD', termsDays: int(f, 'termsDays'), leadTimeDays: int(f, 'leadTimeDays'), note: str(f, 'note') });

export async function createSupplierAction(f: FormData) {
  const { actor } = await requireStaff();
  const ip = await clientIp();
  await run('/admin/purchasing/suppliers', 'Supplier added.', () => createSupplier(actor, supplierInput(f), { ip }), (r) => `/admin/purchasing/suppliers/${(r as { id: number }).id}`);
}

export async function updateSupplierAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'id');
  await run(`/admin/purchasing/suppliers/${id}`, 'Saved.', async () => updateSupplier(actor, id, { ...supplierInput(f), active: f.get('active') === 'on' }, { ip: await clientIp() }));
}

export async function setSupplierItemAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'supplierId');
  // An error comes back to the same search, so the row and what was typed are still there (QA loop 2026-12-03, B4-19)
  const find = str(f, 'find');
  const path = find ? `/admin/purchasing/suppliers/${id}?${new URLSearchParams({ find })}` : `/admin/purchasing/suppliers/${id}`;
  await run(path, 'Item saved.', () => setSupplierItem(actor, id, { stockItemId: int(f, 'stockItemId'), supplierSku: str(f, 'supplierSku'), casePack: int(f, 'casePack') || 1, minOrder: int(f, 'minOrder') || 1, leadTimeDays: num(f, 'leadTimeDays'), lastCost: str(f, 'lastCost') ? readable(cents(f, 'lastCost')) : null, preferred: f.get('preferred') === 'on' }), () => `/admin/purchasing/suppliers/${id}`);
}

// ---- Purchase orders ----

const po = (id: number) => `/admin/purchasing/orders/${id}`;

/** The lines the new-order form sends as JSON: [{ stockItemId, quantity, unitCost: "12.50" }]. */
function linesOf(f: FormData): PoLineInput[] {
  try {
    const raw = JSON.parse(str(f, 'lines') || '[]') as { stockItemId: unknown; quantity: unknown; unitCost: unknown }[];
    return raw.map((l) => ({ stockItemId: Number(l.stockItemId), quantity: Number(l.quantity), unitCost: moneyCents(l.unitCost) })); // (QA loop 2026-12-03, SO3-1) a decimal comma is read as one
  } catch { return []; }
}

export async function createPoAction(f: FormData) {
  const { actor } = await requireStaff();
  const ip = await clientIp();
  const lines = linesOf(f);
  await run('/admin/purchasing/orders/new', lines.length ? 'Purchase order created.' : 'Purchase order created. Add the lines.', () => createPo(actor, { supplierId: int(f, 'supplierId'), destinationId: int(f, 'destinationId'), currency: str(f, 'currency') || undefined, reference: str(f, 'reference'), expectedOn: str(f, 'expectedOn') || null, note: str(f, 'note'), lines }, { ip, idempotencyKey: str(f, 'key') || undefined }), (r) => po((r as { id: number }).id)); // key: QA loop 2026-12-03, L1 O-2
}

/** For the "Add products" dialog on a new purchase order. */
export async function searchPoItemsAction(q: string, supplierId: number | null): Promise<PoPickRow[]> {
  const { actor } = await requireStaff();
  if (!can(actor, 'po.draft')) return [];
  return browsePoItems(actor.organisationId, String(q ?? '').slice(0, 100), supplierId && Number.isSafeInteger(supplierId) ? supplierId : null);
}

export async function setPoLineAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  // A cost of only spaces was read as $0; it's refused like any unreadable cost, except on Remove (QA loop 2026-12-03, B4-18)
  const quantity = int(f, 'quantity');
  await run(po(id), 'Line saved.', () => setPoLine(actor, id, { stockItemId: int(f, 'stockItemId'), quantity, unitCost: quantity > 0 && !str(f, 'unitCost') ? NaN : cents(f, 'unitCost') }));
}

export async function addExtraCostAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  await run(po(id), (r) => ((r as { adjustment: unknown }).adjustment ? 'Landed cost adjustment posted: average costs updated.' : 'Cost added.'), async () => addExtraCost(actor, id, { type: str(f, 'type') as keyof typeof EXTRA_TYPES, description: str(f, 'description'), amount: cents(f, 'amount'), currency: str(f, 'currency') }, { ip: await clientIp() }));
}

export async function submitPoAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  await run(po(id), 'Sent for approval.', async () => orAlready(async () => submitPo(actor, id, { ip: await clientIp() }), poStatus(actor.organisationId, id), 'submitted'));
}

export async function decidePoAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  const d = str(f, 'decision') === 'approve' ? 'approve' : 'reject';
  await run(po(id), d === 'approve' ? 'Approved: the rate is fixed on the order.' : 'Sent back to draft.', async () => (d === 'approve' ? orAlready(async () => decidePo(actor, id, d, str(f, 'note'), { ip: await clientIp() }), poStatus(actor.organisationId, id), 'approved') : decidePo(actor, id, d, str(f, 'note'), { ip: await clientIp() })));
}

export async function markOrderedAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  // The incoming transfer's number read like a stock transfer; say what to do instead (QA loop 2026-12-03, L1 O-25)
  await run(po(id), 'Marked as sent. Receive the goods on this order when they arrive.', async () => orAlready(async () => markOrdered(actor, id, { ip: await clientIp() }), poStatus(actor.organisationId, id), 'ordered'));
}

export async function cancelPoAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  await run(po(id), 'Cancelled.', async () => cancelPo(actor, id, str(f, 'reason'), { ip: await clientIp() }));
}

export async function closePoAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  await run(po(id), 'Closed.', () => closePo(actor, id));
}

export async function receivePoAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'poId');
  const ids = f.getAll('lineId').map(Number);
  const lines = ids.map((lid) => ({
    poLineId: lid, expectedDue: str(f, `due_${lid}`) ? int(f, `due_${lid}`) : null, accept: int(f, `accept_${lid}`), reject: int(f, `reject_${lid}`), cancel: int(f, `cancel_${lid}`),
    rejectReason: (str(f, `reason_${lid}`) || undefined) as keyof typeof REJECT_REASONS | undefined, supplierLot: str(f, `lot_${lid}`) || undefined, expiresOn: str(f, `expires_${lid}`) || null,
  }));
  await run(po(id), (r) => { const x = r as { done: boolean; overReceived: number }; return `${x.done ? 'Received in full.' : 'Receipt recorded.'}${x.overReceived ? ` ${x.overReceived} more units than ordered: flagged.` : ''}`; },
    async () => receivePo(actor, id, { lines, idempotencyKey: str(f, 'key') || randomUUID() }, { ip: await clientIp() }));
}

// ---- Bills and payments ----

export async function createBillAction(f: FormData) {
  const { actor } = await requireStaff();
  const poId = num(f, 'poId');
  const ids = f.getAll('poLineId').map(Number);
  const lines = ids.map((lid) => ({ poLineId: lid, quantity: int(f, `qty_${lid}`), unitCost: cents(f, `cost_${lid}`) })).filter((l) => l.quantity);
  if (str(f, 'desc')) lines.push({ poLineId: null as unknown as number, quantity: int(f, 'descQty') || 1, unitCost: cents(f, 'descCost') });
  const extras = str(f, 'extraAmount') ? [{ description: str(f, 'extraDesc') || 'Freight and fees', amount: cents(f, 'extraAmount') }] : [];
  const from = poId ? `/admin/purchasing/bills/new?po=${poId}` : `/admin/purchasing/bills/new?supplier=${str(f, 'supplierId')}`;
  // A bill with no purchase order has nothing to match (29 Nov test, R2-L6)
  await run(from, (r) => (!poId ? 'Bill recorded.' : (r as { match: string }).match === 'matched' ? 'Bill recorded: it matches the order.' : 'Bill recorded, but it doesn’t match the order. Check the differences.'),
    async () => createBill(actor, { supplierId: int(f, 'supplierId'), poId, supplierRef: str(f, 'supplierRef'), billDate: str(f, 'billDate'), currency: str(f, 'currency') || undefined, lines: lines.map((l) => ({ ...l, description: l.poLineId ? undefined : str(f, 'desc') })), extras }, { ip: await clientIp(), idempotencyKey: str(f, 'key') || undefined }), // key: QA loop 2026-12-03, L1 O-11
    (r) => `/admin/purchasing/bills/${(r as { id: number }).id}`);
}

export async function acceptVarianceAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'billId');
  await run(`/admin/purchasing/bills/${id}`, 'Difference accepted. The bill can be paid.', async () => acceptVariance(actor, id, str(f, 'note'), { ip: await clientIp() }));
}

export async function voidBillAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'billId');
  await run(`/admin/purchasing/bills/${id}`, 'Bill voided.', async () => voidBill(actor, id, str(f, 'reason'), { ip: await clientIp() }));
}

export async function payBillAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'billId');
  const amount = cents(f, 'amount');
  // The message says the rate the two amounts imply; far off the day's rate a note is needed (29 Nov test, R2-M8)
  await run(`/admin/purchasing/bills/${id}`, (r) => { const { fxGainCents: g, impliedRate: rate } = r as { fxGainCents: number; impliedRate: number | null }; return `Payment recorded${rate ? ` at a rate of ${rate.toFixed(4)}` : ''}.${g ? ` Exchange ${g > 0 ? 'gain' : 'loss'} ${money(Math.abs(g) / 100)}.` : ''}`; },
    async () => recordSupplierPayment(actor, { supplierId: int(f, 'supplierId'), paidOn: str(f, 'paidOn'), currency: str(f, 'currency'), amount, usdCents: str(f, 'currency') === 'USD' ? amount : cents(f, 'usd'), method: str(f, 'method'), reference: str(f, 'reference'), rateNote: str(f, 'rateNote'), allocations: [{ billId: id, amount }] }, { ip: await clientIp() }));
}

export async function applyCreditAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'billId');
  await run(`/admin/purchasing/bills/${id}`, 'Credit applied.', async () => applyCredit(actor, int(f, 'creditId'), id, cents(f, 'amount'), { ip: await clientIp() }));
}

// ---- Returns to supplier ----

export async function createRtsAction(f: FormData) {
  const { actor } = await requireStaff();
  const lots = f.getAll('lotId').map(Number);
  await run('/admin/purchasing/returns', 'Return created: the units are on hold.', async () => createRts(actor, { supplierId: int(f, 'supplierId'), locationId: int(f, 'locationId'), reason: str(f, 'reason') as keyof typeof RTS_REASONS, note: str(f, 'note'), lines: lots.flatMap((l) => [{ lotId: l, quantity: int(f, `qty_${l}`) }, { lotId: l, quantity: int(f, `dmg_${l}`), damaged: true }]).filter((l) => l.quantity > 0) }, { ip: await clientIp(), idempotencyKey: str(f, 'key') || undefined })); // dmg_: damaged units (QA loop 2026-12-03, L1 O-4)
}

export async function rtsStepAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'rtsId');
  const step = str(f, 'step');
  if (step === 'send') await run('/admin/purchasing/returns', 'Sent back to the supplier.', async () => orAlready(async () => sendRts(actor, id, { ip: await clientIp() }), rtsStatus(actor.organisationId, id), 'sent'));
  if (step === 'cancel') await run('/admin/purchasing/returns', 'Return cancelled: the units are back in stock as they were, available or damaged.', async () => orAlready(async () => cancelRts(actor, id, { ip: await clientIp() }), rtsStatus(actor.organisationId, id), 'cancelled')); // a second click isn't an error (QA loop 2026-12-03, SO3-14)
  await run('/admin/purchasing/returns', 'Credit note recorded.', async () => orAlready(async () => creditRts(actor, id, { supplierRef: str(f, 'supplierRef'), billDate: str(f, 'billDate'), currency: str(f, 'currency'), amount: cents(f, 'amount'), replacementPoId: num(f, 'replacementPoId') }, { ip: await clientIp() }), rtsStatus(actor.organisationId, id), 'credited'));
}

// ---- Transfers and replenishment ----

/** The form carries a key, so a double-click drafts one transfer (QA loop 2026-12-03, O2-5). */
export async function createTransferAction(f: FormData) {
  const { actor } = await requireStaff();
  const lots = f.getAll('lotId').map(Number);
  await run('/admin/inventory/transfers', 'Transfer drafted.', async () => createTransfer(actor, { originId: int(f, 'originId'), destinationId: int(f, 'destinationId'), note: str(f, 'note'), lines: lots.map((l) => ({ lotId: l, quantity: int(f, `qty_${l}`) })).filter((l) => l.quantity > 0) }, { ip: await clientIp(), idempotencyKey: str(f, 'key') || undefined }), (r) => `/admin/inventory/transfers/${(r as { id: number }).id}`);
}

export async function transferStepAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'transferId');
  const path = `/admin/inventory/transfers/${id}`;
  const step = str(f, 'step');
  if (step === 'ready') await run(path, 'Ready: the units are set aside.', () => orAlready(() => markReady(actor, id), transferStatus(actor.organisationId, id), 'ready'));
  if (step === 'ship') await run(path, 'Shipped.', () => orAlready(() => shipTransfer(actor, id), transferStatus(actor.organisationId, id), 'in_transit'));
  if (step === 'cancel') await run(path, 'Cancelled.', () => orAlready(() => cancelTransfer(actor, id), transferStatus(actor.organisationId, id), 'cancelled')); // (QA loop 2026-12-03, SO3-14)
  const lines = f.getAll('lineId').map(Number).map((lid) => ({ lineId: lid, accept: int(f, `accept_${lid}`), reject: int(f, `reject_${lid}`), cancel: int(f, `cancel_${lid}`) }));
  // "In full" only when nothing was damaged or not coming (QA loop 2026-12-03, L1 O-21)
  await run(path, (r) => { const x = r as { done: boolean; rejected?: number; cancelled?: number }; return !x.done ? 'Receipt recorded.' : !x.rejected && !x.cancelled ? 'Received in full.' : `Transfer closed: ${x.rejected ?? 0} damaged and ${x.cancelled ?? 0} not coming.`; }, async () => receiveTransfer(actor, id, { lines }, { ip: await clientIp() }));
}

export async function setStockRuleAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/inventory/replenishment', 'Saved.', () => setStockRule(actor, { stockItemId: int(f, 'stockItemId'), locationId: int(f, 'locationId'), minQty: int(f, 'minQty'), maxQty: int(f, 'maxQty') }));
}

export async function createFromSuggestionsAction(f: FormData) {
  const { actor } = await requireStaff();
  const picked = f.getAll('pick').map((v) => JSON.parse(String(v)) as Suggestion);
  await run('/admin/inventory/replenishment', (r) => { const m = r as { transfers: string[]; orders: string[] }; return `Drafted ${[...m.transfers, ...m.orders].join(', ') || 'nothing'}.`; }, () => createFromSuggestions(actor, picked));
}

export async function reorderAction(f: FormData) {
  const { actor } = await requireStaff();
  // Back to the same location filter, after an error too (QA loop 2026-12-03, O2-15)
  const path = str(f, 'location') ? `/admin/inventory/reorder?${new URLSearchParams({ location: str(f, 'location') })}` : '/admin/inventory/reorder';
  const id = int(f, 'id');
  if (str(f, 'step') === 'recalculate') await run(path, (r) => `Recalculated: ${r as number} new.`, () => recalculate(actor));
  if (str(f, 'step') === 'dismiss') await run(path, 'Dismissed. It comes back only if the numbers change.', () => orAlready(() => dismissSuggestion(actor, id), suggestionStatus(actor.organisationId, id), 'dismissed'));
  await run(path, 'Minimum and maximum saved.', () => orAlready(() => acceptSuggestion(actor, id, { minQty: int(f, 'minQty'), maxQty: int(f, 'maxQty') }), suggestionStatus(actor.organisationId, id), 'accepted'));
}

// ---- Accounts, invoices, payments ----

/** Whole days only: "30.5" became 31 and "1e2" 100; anything else is NaN and the module says what to enter (QA loop 2026-12-03, B4-10). */
const days = (f: FormData, k: string) => (str(f, k) === '' ? 0 : /^\d{1,6}$/.test(str(f, k)) ? Number(str(f, k)) : NaN);
/** Blank terms are 0 days only with no credit limit: a cleared box with a limit made every invoice due on the day (QA loop 2026-12-03, B5-8). */
const terms = (f: FormData) => (str(f, 'termsDays') === '' && str(f, 'creditLimit') !== '' && cents(f, 'creditLimit') !== 0 ? NaN : days(f, 'termsDays'));
const companyInput = (f: FormData) => ({ name: str(f, 'name'), type: (str(f, 'type') === 'reseller' ? 'reseller' : 'business') as 'business' | 'reseller', phone: str(f, 'phone'), email: str(f, 'email'), address: str(f, 'address'), taxNumber: str(f, 'taxNumber'), paymentTermsDays: terms(f), creditLimitCents: str(f, 'creditLimit') ? readable(cents(f, 'creditLimit')) : 0 });

export async function createCompanyAction(f: FormData) {
  const { actor } = await requireStaff();
  const ip = await clientIp();
  await run('/admin/accounts', 'Account added.', () => createCompany(actor, companyInput(f), { ip }), (r) => `/admin/accounts/${(r as { id: number }).id}`);
}

export async function updateCompanyAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'id');
  await run(`/admin/accounts/${id}`, 'Saved.', async () => updateCompany(actor, id, { ...companyInput(f), status: str(f, 'status') || undefined }, { ip: await clientIp() }));
}

/** The Accountant's terms and credit limit form (QA loop 2026-12-03, B4-11). */
export async function setCompanyCreditAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'id');
  await run(`/admin/accounts/${id}`, 'Saved.', async () => setCompanyCredit(actor, id, { paymentTermsDays: terms(f), creditLimitCents: str(f, 'creditLimit') ? readable(cents(f, 'creditLimit')) : 0 }, { ip: await clientIp() }));
}

export async function createInvoiceAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  // A price with fractions of a cent (0.333) is refused rather than rounded quietly; a quantity like 1.5 too (QA loop 2026-12-03, L1 F-16)
  const exact = (k: string) => (/\.\d{3,}$/.test(str(f, k)) ? NaN : cents(f, k));
  const whole = (k: string) => (str(f, k) === '' ? 0 : Number(str(f, k)));
  const lines = [0, 1, 2, 3, 4].map((i) => ({ description: str(f, `desc_${i}`), lotCode: str(f, `lot_${i}`), quantity: whole(`qty_${i}`), unitPriceCents: exact(`price_${i}`) })).filter((l) => l.description);
  await run(`/admin/accounts/${id}`, (r) => `Invoice ${(r as { number: string }).number} raised.`, async () => createInvoice(actor, { companyId: id, customerPo: str(f, 'customerPo'), note: str(f, 'note'), lines }, { ip: await clientIp() }));
}

export async function voidInvoiceAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  await run(`/admin/accounts/${id}`, 'Invoice voided.', async () => voidInvoice(actor, int(f, 'invoiceId'), str(f, 'reason'), { ip: await clientIp() }));
}

export async function creditNoteAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  await run(`/admin/accounts/${id}`, (r) => `Credit note ${(r as { number: string }).number} issued.`, async () => createCreditNote(actor, { companyId: id, invoiceId: num(f, 'invoiceId'), amountCents: cents(f, 'amount'), reason: str(f, 'reason') }, { ip: await clientIp() }));
}

export async function customerPaymentAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  // The form's key makes a double-click record one payment; a repeat of amount and reference needs the tick (29 Nov test, R2-M6)
  await run(`/admin/accounts/${id}`, (r) => { const x = r as { payment: { number: string; amountCents: number }; allocated: number }; return `Payment ${x.payment.number} recorded${x.allocated < x.payment.amountCents ? `; ${money((x.payment.amountCents - x.allocated) / 100)} kept on account` : ''}.`; },
    async () => recordCustomerPayment(actor, { companyId: id, receivedOn: str(f, 'receivedOn') || undefined, method: str(f, 'method'), reference: str(f, 'reference'), amountCents: cents(f, 'amount'), idempotencyKey: str(f, 'key') || undefined, confirmDuplicate: str(f, 'separate') === '1' }, { ip: await clientIp() }));
}

/** Puts credit already on the account against its open invoices (QA loop 2026-12-03, L1 F-7). */
export async function applyAccountCreditAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  await run(`/admin/accounts/${id}`, (r) => `${money(Number(r) / 100)} of credit applied to open invoices.`, async () => applyAccountCredit(actor, id, { ip: await clientIp() }));
}

export async function releaseHoldAction(f: FormData) {
  const { actor } = await requireStaff();
  const id = int(f, 'companyId');
  await run(`/admin/accounts/${id}`, (r) => `Hold released until ${r}.`, async () => releaseHold(actor, id, str(f, 'note'), { ip: await clientIp() }));
}

// ---- Exchange rates ----

export async function setRateAction(f: FormData) {
  const { actor } = await requireStaff();
  // "0,65" is read as 0.65 like money fields; "1e-5" is refused; a big jump needs the tick (QA loop 2026-12-03, B4-15, B4-17, B4-30)
  const typed = str(f, 'rate').replace(/^(\d+),(\d+)$/, '$1.$2');
  const rate = /^\d*\.?\d+$/.test(typed) ? Number(typed) : NaN;
  await run('/admin/finance/rates', 'Rate saved.', async () => setRate(actor, { currency: str(f, 'currency'), rateDate: str(f, 'rateDate'), rate, confirmed: f.get('confirmed') === 'on' }, { ip: await clientIp() }));
}

export async function setCurrencyAction(f: FormData) {
  const { actor } = await requireStaff();
  await run('/admin/finance/rates', 'Saved.', async () => setCurrencyEnabled(actor, { code: str(f, 'code'), name: str(f, 'name'), enabled: str(f, 'enabled') === '1' }, { ip: await clientIp() }));
}
