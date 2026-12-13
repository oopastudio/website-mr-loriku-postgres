// Business accounts, customer invoices, credit notes, payments, statements and credit hold (spec section
// 12, phase 2). Invoices, credit notes and receipts are numbered from gap-free series; a mistake is voided
// or corrected with a credit note, never deleted.
//
// Credit hold: an account is held automatically when an invoice is more than the set number of days
// overdue (Settings, default 30) or the balance passes its credit limit. A held account can't be invoiced
// on terms until the Owner or Accountant releases the hold (logged); a release lasts a set number of days.
// A credit limit of 0 means no limit has been set.

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { money } from '@/lib/format';
import { idempotent } from '@/lib/idempotency';
import { allocate } from '@/lib/numbering';
import { can, requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { addDays, diliDay } from '@/modules/platform/fx';
import { requireOpenPeriod, requireRecentDay } from '@/modules/finance/periods';
import { bucketOf, type Aged } from '@/modules/purchasing/payables';
import { settingNumber } from '@/modules/purchasing/service';
import { companies, creditNotes, customerAllocations, customerPayments, invoiceLines, invoices, type Company } from './schema';
import { MONEY_MAX_CENTS } from '@/lib/money-input';

export class AccountsError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new AccountsError(m); };
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

export type CompanyInput = { name: string; type: 'business' | 'reseller'; phone?: string; email?: string; address?: string; taxNumber?: string; paymentTermsDays: number; creditLimitCents: number };

/** Terms are whole days from 0 to 365 and the limit isn't negative: "-5" was saved as 0 and "100000" days was
 *  accepted (QA loop 2026-12-03, B4-10). */
function checkCredit(input: { paymentTermsDays: number; creditLimitCents: number }) {
  if (!Number.isInteger(input.paymentTermsDays) || input.paymentTermsDays < 0 || input.paymentTermsDays > 365) fail('Enter the payment terms as whole days from 0 to 365.');
  if (!Number.isSafeInteger(input.creditLimitCents)) fail('Enter the credit limit like 500.00.');
  if (input.creditLimitCents < 0) fail('The credit limit can’t be negative. Enter 0 or leave it blank if they can’t buy on account.');
  // One extra zero gave a $1 trillion limit (QA loop 2026-12-03, B5-3)
  if (input.creditLimitCents > MONEY_MAX_CENTS) fail('The credit limit can be up to $1,000,000.00. Check the amount.');
}

export async function createCompany(actor: Actor, input: CompanyInput, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'account.approve');
  if (!input.name.trim()) fail('Enter the company name.');
  if (!['business', 'reseller'].includes(input.type)) fail('Choose business or reseller.');
  checkCredit(input);
  if (input.paymentTermsDays !== 0 || input.creditLimitCents !== 0) requirePermission(actor, 'credit.manage');
  return withOrg(async (tx) => {
    const { number: code } = await allocate(tx, actor.organisationId, input.type === 'reseller' ? 'reseller_account' : 'business_account');
    const [{ id }] = await tx.insert(companies).values({
      organisationId: actor.organisationId, code, name: input.name.trim(), type: input.type, phone: input.phone?.trim() || null, email: input.email?.trim() || null,
      address: input.address?.trim() || null, taxNumber: input.taxNumber?.trim() || null, paymentTermsDays: Math.max(0, Math.round(input.paymentTermsDays)), creditLimitCents: Math.max(0, Math.round(input.creditLimitCents)),
    }).returning();
    const [c] = await tx.select().from(companies).where(eq(companies.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'company.create', actorStaffId: actor.staffId, entityType: 'company', entityId: c.id, after: c, ip: ctx.ip });
    return c;
  }, actor.organisationId);
}

/** Terms and credit limit are credit.manage (Owner, Accountant); contact details are account.approve. */
export async function updateCompany(actor: Actor, id: number, input: CompanyInput & { status?: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'account.approve');
  return withOrg(async (tx) => {
    const [before] = await tx.select().from(companies).where(eq(companies.id, id));
    if (!before) fail('Account not found.');
    if (input.paymentTermsDays !== before.paymentTermsDays || input.creditLimitCents !== before.creditLimitCents) {
      // A Manager's page sends the values it showed; if they changed since, say so rather than "not allowed" (QA loop 2026-12-03, B4-21)
      if (!can(actor, 'credit.manage')) fail('The terms or credit limit changed since you opened this page. Reload it and save again.');
      checkCredit(input);
    }
    await tx.update(companies).set({
      name: input.name.trim() || before.name, phone: input.phone?.trim() || null, email: input.email?.trim() || null, address: input.address?.trim() || null, taxNumber: input.taxNumber?.trim() || null,
      paymentTermsDays: Math.max(0, Math.round(input.paymentTermsDays)), creditLimitCents: Math.max(0, Math.round(input.creditLimitCents)), status: input.status ?? before.status,
    }).where(eq(companies.id, id));
    const [c] = await tx.select().from(companies).where(eq(companies.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'company.update', actorStaffId: actor.staffId, entityType: 'company', entityId: id, before, after: c, ip: ctx.ip });
    return c;
  }, actor.organisationId);
}

/** Terms and credit limit alone (credit.manage), for the Accountant, who has no account.approve to save the
 *  rest of the details (QA loop 2026-12-03, B4-11). */
export async function setCompanyCredit(actor: Actor, id: number, input: { paymentTermsDays: number; creditLimitCents: number }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'credit.manage');
  checkCredit(input);
  return withOrg(async (tx) => {
    const [before] = await tx.select().from(companies).where(eq(companies.id, id)).for('update');
    if (!before) fail('Account not found.');
    await tx.update(companies).set({ paymentTermsDays: input.paymentTermsDays, creditLimitCents: input.creditLimitCents }).where(eq(companies.id, id));
    const [c] = await tx.select().from(companies).where(eq(companies.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'company.credit', actorStaffId: actor.staffId, entityType: 'company', entityId: id, before: { paymentTermsDays: before.paymentTermsDays, creditLimitCents: before.creditLimitCents }, after: { paymentTermsDays: c.paymentTermsDays, creditLimitCents: c.creditLimitCents }, ip: ctx.ip });
    return c;
  }, actor.organisationId);
}

/** What the company owes now: open invoice balances less unallocated credit notes and payments. */
export async function balanceOf(tx: Tx, companyId: number) {
  const [r] = rowsOf<{ balance: string }>(await tx.execute(sql`
    select (select coalesce(sum(total_cents - paid_cents), 0) from invoices where company_id = ${companyId} and status in ('open','part_paid'))
         - (select coalesce(sum(amount_cents - allocated_cents), 0) from credit_notes where company_id = ${companyId})
         - (select coalesce(sum(amount_cents - allocated_cents), 0) from customer_payments where company_id = ${companyId}) as balance`));
  return Number(r?.balance ?? 0);
}

/** balanceOf for many companies in one grouped query, by company id (0 when nothing is owed). One query per
 *  company made /staff/accounts take 11–13 s (pre-production test 13 Dec 2026, finding 9). */
export async function balancesOf(tx: Tx, companyIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(companyIds)];
  if (!ids.length) return new Map();
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  const rows = rowsOf<{ company_id: number; balance: string | number }>(await tx.execute(sql`
    select company_id, sum(owed) as balance from (
      select company_id, sum(total_cents - paid_cents) as owed from invoices where company_id in (${list}) and status in ('open','part_paid') group by company_id
      union all select company_id, -sum(amount_cents - allocated_cents) from credit_notes where company_id in (${list}) group by company_id
      union all select company_id, -sum(amount_cents - allocated_cents) from customer_payments where company_id in (${list}) group by company_id
    ) b group by company_id`));
  const out = new Map(ids.map((id) => [id, 0]));
  for (const r of rows) out.set(Number(r.company_id), Number(r.balance ?? 0));
  return out;
}

/** What open on-account orders will still add to the balance: each open order on terms (not declined), less what
 *  has already been invoiced for it. balanceOf counts invoices only, so without this an account could place any
 *  number of orders on terms before the first invoice (QA loop 2026-12-03, W5-2). */
export async function openOnAccountCents(tx: Tx, companyId: number) {
  const [r] = rowsOf<{ open: string }>(await tx.execute(sql`
    select coalesce(sum(greatest(o.total_cents - o.paid_cents - coalesce((select sum(i.total_cents) from invoices i where i.order_id = o.id and i.status <> 'void'), 0), 0)), 0) as open
      from orders o where o.company_id = ${companyId} and o.payment_method = 'terms' and o.status = 'open' and o.approval <> 'rejected'`));
  return Number(r?.open ?? 0);
}

/** Whether new invoices on terms are blocked, and why. */
export async function holdState(tx: Tx, c: Company, today = diliDay()) {
  if (c.holdOverrideUntil && c.holdOverrideUntil >= today) return { held: false, reason: null as string | null };
  const days = await settingNumber(tx, 'credit_hold_days_overdue', 30);
  const [od] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number), oldest: sql<string>`to_char(min(${invoices.dueOn}), 'YYYY-MM-DD')` }).from(invoices)
    .where(and(eq(invoices.companyId, c.id), inArray(invoices.status, ['open', 'part_paid']), sql`${invoices.dueOn} < ${addDays(today, -days)}`));
  if (Number(od.n)) return { held: true, reason: `${od.n} invoice${Number(od.n) === 1 ? '' : 's'} more than ${days} days overdue (oldest due ${od.oldest})` };
  if (c.creditLimitCents > 0) {
    const bal = await balanceOf(tx, c.id);
    if (bal > c.creditLimitCents) return { held: true, reason: `Balance ${money(bal / 100)} is over the ${money(c.creditLimitCents / 100)} credit limit` };
  }
  return { held: false, reason: null };
}

/** The largest invoice the system takes: amounts are whole cents in 32-bit columns (QA loop 2026-12-03, L1 F-6). */
export const MAX_INVOICE_CENTS = 1_000_000_000;

export type InvoiceInput = { companyId: number; issuedOn?: string; customerPo?: string; note?: string; orderId?: number | null; lines: { description: string; variantId?: number | null; lotCode?: string; quantity: number; unitPriceCents: number }[] };

/** Raises an invoice on terms (invoice.create). Refused while the account is on credit hold or it would pass the limit. */
export async function createInvoice(actor: Actor, input: InvoiceInput, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'invoice.create');
  const lines = input.lines.filter((l) => l.description.trim());
  if (!lines.length) fail('Add at least one line.');
  // Say which line and which field is wrong, in dollars, and refuse amounts the invoice can't hold (QA loop 2026-12-03, L1 F-6, F-16)
  lines.forEach((l, i) => {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) fail(`Line ${i + 1}: enter the quantity as a whole number above 0.`);
    if (!Number.isInteger(l.unitPriceCents)) fail(`Line ${i + 1}: enter the price in dollars and cents, like 12.50.`);
    if (l.unitPriceCents < 0) fail(`Line ${i + 1}: the price can’t be below zero.`);
  });
  const gross = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
  if (gross > MAX_INVOICE_CENTS) fail(`That invoice comes to more than ${money(MAX_INVOICE_CENTS / 100)}. Check the quantities and prices.`);
  if (gross === 0) fail('The invoice adds up to $0.00. Enter the prices.');
  const issuedOn = input.issuedOn ?? diliDay();
  if (!isDay(issuedOn) || issuedOn > diliDay()) fail('Enter the invoice date (not in the future).');
  requireRecentDay(issuedOn, fail); // (QA loop 2026-12-03, L1 F-1)
  return withOrg(async (tx) => {
    await requireOpenPeriod(tx, actor.organisationId, issuedOn, fail);
    const [c] = await tx.select().from(companies).where(eq(companies.id, input.companyId)).for('update');
    if (!c || c.status !== 'approved') fail('Choose an approved account.');
    const hold = await holdState(tx, c, issuedOn);
    if (c.onHold && !(c.holdOverrideUntil && c.holdOverrideUntil >= diliDay())) fail(`${c.name} is on credit hold: ${c.holdReason ?? hold.reason}. The Owner or Accountant can release it.`);
    if (hold.held) fail(`${c.name} can’t be invoiced on terms: ${hold.reason}.`);
    const subtotal = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0);
    const taxRate = await settingNumber(tx, 'sales_tax_rate_percent', 0);
    const tax = Math.round((subtotal * taxRate) / 100);
    if (c.creditLimitCents > 0 && (await balanceOf(tx, c.id)) + subtotal + tax > c.creditLimitCents) fail(`This invoice would take ${c.name} over its credit limit of ${money(c.creditLimitCents / 100)}.`);
    const { number } = await allocate(tx, actor.organisationId, 'invoice', { at: new Date(`${issuedOn}T12:00:00+09:00`) });
    const [{ id: invId }] = await tx.insert(invoices).values({
      organisationId: actor.organisationId, number, companyId: c.id, orderId: input.orderId ?? null, customerPo: input.customerPo?.trim() || null, issuedOn, dueOn: addDays(issuedOn, c.paymentTermsDays),
      subtotalCents: subtotal, taxCents: tax, totalCents: subtotal + tax, note: input.note?.trim() || null, createdBy: actor.staffId,
    }).returning();
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invId));
    await tx.insert(invoiceLines).values(lines.map((l) => ({ organisationId: actor.organisationId, invoiceId: inv.id, description: l.description.trim(), variantId: l.variantId ?? null, lotCode: l.lotCode?.trim() || null, quantity: l.quantity, unitPriceCents: l.unitPriceCents, totalCents: l.quantity * l.unitPriceCents })));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'invoice.create', actorStaffId: actor.staffId, entityType: 'invoice', entityId: inv.id, after: { number, company: c.code, total: inv.totalCents }, ip: ctx.ip });
    return inv;
  }, actor.organisationId);
}

/** Voids an invoice nothing has been paid against; the number stays used (gap-free series). */
export async function voidInvoice(actor: Actor, id: number, reason: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'invoice.create');
  if (!reason.trim()) fail('Say why the invoice is void.');
  return withOrg(async (tx) => {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
    if (!inv) fail('Invoice not found.');
    if (inv.paidCents > 0) fail('Payments or credits are allocated to it. Issue a credit note instead.');
    await tx.update(invoices).set({ status: 'void', note: `${inv.note ? `${inv.note}\n` : ''}Void: ${reason.trim()}` }).where(eq(invoices.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'invoice.void', actorStaffId: actor.staffId, entityType: 'invoice', entityId: id, after: { reason }, ip: ctx.ip });
  }, actor.organisationId);
}

async function settle(tx: Tx, organisationId: number, invoiceId: number, amount: number, from: { paymentId?: number; creditNoteId?: number }) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!inv || inv.status === 'void') return fail('Invoice not found.');
  const left = inv.totalCents - inv.paidCents;
  const take = Math.min(left, amount);
  if (take <= 0) return 0;
  await tx.insert(customerAllocations).values({ organisationId, invoiceId, paymentId: from.paymentId ?? null, creditNoteId: from.creditNoteId ?? null, amountCents: take });
  const paid = inv.paidCents + take;
  await tx.update(invoices).set({ paidCents: paid, status: paid >= inv.totalCents ? 'paid' : 'part_paid' }).where(eq(invoices.id, invoiceId));
  return take;
}

/** Allocates to the given invoices, or else oldest due first. Returns the amount allocated. */
async function allocateTo(tx: Tx, organisationId: number, companyId: number, amount: number, from: { paymentId?: number; creditNoteId?: number }, invoiceIds?: number[]) {
  const open = await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.companyId, companyId), inArray(invoices.status, ['open', 'part_paid']), invoiceIds?.length ? inArray(invoices.id, invoiceIds) : sql`true`)).orderBy(asc(invoices.dueOn), asc(invoices.id));
  let left = amount;
  for (const i of open) { if (left <= 0) break; left -= await settle(tx, organisationId, i.id, left, from); }
  return amount - left;
}

export async function createCreditNote(actor: Actor, input: { companyId: number; invoiceId?: number | null; amountCents: number; reason: string; issuedOn?: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'invoice.create');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) fail('Enter the amount.');
  if (input.amountCents > MAX_INVOICE_CENTS) fail(`That is more than ${money(MAX_INVOICE_CENTS / 100)}. Check the amount.`); // (QA loop 2026-12-03, L1 F-6)
  if (!input.reason.trim()) fail('Say what the credit is for.');
  const issuedOn = input.issuedOn ?? diliDay();
  if (!isDay(issuedOn) || issuedOn > diliDay()) fail('Enter the credit note date (not in the future).');
  requireRecentDay(issuedOn, fail); // (QA loop 2026-12-03, L1 F-1)
  return withOrg(async (tx) => {
    await requireOpenPeriod(tx, actor.organisationId, issuedOn, fail);
    const [c] = await tx.select().from(companies).where(eq(companies.id, input.companyId));
    if (!c) fail('Account not found.');
    // Only an approved account can be credited (29 Nov test, M11)
    if (c.status !== 'approved') fail(`${c.name} isn’t an approved account, so it can’t be credited.`);
    // Credit notes against an invoice can't add up to more than it charged (29 Nov test, R2-L2). On a paid
    // invoice the credit stays on the account; on an open one it pays off what is left first.
    if (input.invoiceId) {
      const [inv] = await tx.select().from(invoices).where(and(eq(invoices.id, input.invoiceId), eq(invoices.companyId, c.id))).for('update');
      if (!inv || inv.status === 'void') fail('That invoice isn’t on this account.');
      const [{ credited }] = await tx.select({ credited: sql<number>`coalesce(sum(${creditNotes.amountCents}), 0)`.mapWith(Number) }).from(creditNotes).where(eq(creditNotes.invoiceId, inv.id));
      const left = inv.totalCents - credited;
      if (left <= 0) fail(`${inv.number} has already been credited in full.`);
      if (input.amountCents > left) fail(`Only ${money(left / 100)} of ${inv.number} can still be credited. Credit that much at most.`);
    }
    const { number } = await allocate(tx, actor.organisationId, 'credit_note', { at: new Date(`${issuedOn}T12:00:00+09:00`) });
    const [{ id: cnId }] = await tx.insert(creditNotes).values({ organisationId: actor.organisationId, number, companyId: c.id, invoiceId: input.invoiceId ?? null, issuedOn, amountCents: input.amountCents, reason: input.reason.trim(), createdBy: actor.staffId }).returning();
    const [cn] = await tx.select().from(creditNotes).where(eq(creditNotes.id, cnId));
    const used = input.invoiceId ? await allocateTo(tx, actor.organisationId, c.id, input.amountCents, { creditNoteId: cn.id }, [input.invoiceId]) : 0;
    if (used) await tx.update(creditNotes).set({ allocatedCents: used }).where(eq(creditNotes.id, cn.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'credit_note.create', actorStaffId: actor.staffId, entityType: 'credit_note', entityId: cn.id, after: { number, amount: input.amountCents, invoiceId: input.invoiceId, reason: input.reason }, ip: ctx.ip });
    return cn;
  }, actor.organisationId);
}

/** Money received on account. Allocated to the chosen invoices, or oldest first; anything left stays on account. */
export async function recordCustomerPayment(actor: Actor, input: { companyId: number; receivedOn?: string; method: string; reference?: string; amountCents: number; invoiceIds?: number[]; idempotencyKey?: string; confirmDuplicate?: boolean }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'invoice.create');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) fail('Enter the amount received.');
  if (input.amountCents > MAX_INVOICE_CENTS) fail(`That is more than ${money(MAX_INVOICE_CENTS / 100)}. Check the amount.`); // (QA loop 2026-12-03, L1 F-6)
  const receivedOn = input.receivedOn ?? diliDay();
  if (!isDay(receivedOn) || receivedOn > diliDay()) fail('Enter the date it was received (not in the future).');
  requireRecentDay(receivedOn, fail); // (QA loop 2026-12-03, L1 F-1)
  const { idempotencyKey, confirmDuplicate, ...request } = input;
  return withOrg(async (tx) => {
    // A double-click sends the same form key twice: the second gets the first one's result (29 Nov test, R2-M6)
    if (idempotencyKey) return (await idempotent(tx, actor.organisationId, 'customer.payment', idempotencyKey, request, () => recordPaymentTx(tx, actor, { ...request, confirmDuplicate }, receivedOn, ctx))).result;
    return recordPaymentTx(tx, actor, { ...request, confirmDuplicate }, receivedOn, ctx);
  }, actor.organisationId);
}

async function recordPaymentTx(tx: Tx, actor: Actor, input: { companyId: number; method: string; reference?: string; amountCents: number; invoiceIds?: number[]; confirmDuplicate?: boolean }, receivedOn: string, ctx: { ip?: string | null }) {
  await requireOpenPeriod(tx, actor.organisationId, receivedOn, fail);
  const [c] = await tx.select().from(companies).where(eq(companies.id, input.companyId)).for('update');
  if (!c) fail('Account not found.');
  // The same amount and reference again is probably the same money entered twice (29 Nov test, R2-M6)
  const ref = input.reference?.trim();
  if (ref && !input.confirmDuplicate) {
    const [dup] = await tx.select({ number: customerPayments.number, on: customerPayments.receivedOn }).from(customerPayments)
      .where(and(eq(customerPayments.companyId, c.id), eq(customerPayments.amountCents, input.amountCents), sql`lower(trim(${customerPayments.reference})) = ${ref.toLowerCase()}`)).limit(1);
    if (dup) fail(`${dup.number} (${dup.on}) already has ${money(input.amountCents / 100)} with reference ${ref}. If this is a second payment, tick “It’s a separate payment” and save again.`);
  }
  const { number } = await allocate(tx, actor.organisationId, 'receipt', { at: new Date(`${receivedOn}T12:00:00+09:00`) });
  const [{ id: payId }] = await tx.insert(customerPayments).values({ organisationId: actor.organisationId, number, companyId: c.id, receivedOn, method: input.method || 'bank_transfer', reference: input.reference?.trim() || null, amountCents: input.amountCents, createdBy: actor.staffId }).returning();
  const [p] = await tx.select().from(customerPayments).where(eq(customerPayments.id, payId));
  const used = await allocateTo(tx, actor.organisationId, c.id, input.amountCents, { paymentId: p.id }, input.invoiceIds);
  await tx.update(customerPayments).set({ allocatedCents: used }).where(eq(customerPayments.id, p.id));
  // Paying down may lift an automatic hold at once
  if (c.onHold && !(await holdState(tx, { ...c, onHold: false })).held) await tx.update(companies).set({ onHold: false, holdReason: null }).where(eq(companies.id, c.id));
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'customer.payment', actorStaffId: actor.staffId, entityType: 'customer_payment', entityId: p.id, after: { number, amount: input.amountCents, allocated: used }, ip: ctx.ip });
  return { payment: p, allocated: used };
}

/** Uses credit sitting on the account (unallocated credit notes and payments, oldest first) to pay its open
 *  invoices, oldest due first. Returns the amount applied (QA loop 2026-12-03, L1 F-7). */
export async function applyAccountCredit(actor: Actor, companyId: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'invoice.create');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(companies).where(eq(companies.id, companyId)).for('update');
    if (!c) fail('Account not found.');
    const notes = await tx.select().from(creditNotes).where(and(eq(creditNotes.companyId, c.id), sql`${creditNotes.amountCents} > ${creditNotes.allocatedCents}`)).orderBy(asc(creditNotes.issuedOn), asc(creditNotes.id)).for('update');
    const pays = await tx.select().from(customerPayments).where(and(eq(customerPayments.companyId, c.id), sql`${customerPayments.amountCents} > ${customerPayments.allocatedCents}`)).orderBy(asc(customerPayments.receivedOn), asc(customerPayments.id)).for('update');
    if (!notes.length && !pays.length) fail('There is no credit on this account to apply.');
    let applied = 0;
    for (const n of notes) {
      const used = await allocateTo(tx, actor.organisationId, c.id, n.amountCents - n.allocatedCents, { creditNoteId: n.id });
      if (used) await tx.update(creditNotes).set({ allocatedCents: n.allocatedCents + used }).where(eq(creditNotes.id, n.id));
      applied += used;
    }
    for (const p of pays) {
      const used = await allocateTo(tx, actor.organisationId, c.id, p.amountCents - p.allocatedCents, { paymentId: p.id });
      if (used) await tx.update(customerPayments).set({ allocatedCents: p.allocatedCents + used }).where(eq(customerPayments.id, p.id));
      applied += used;
    }
    if (!applied) fail('No open invoice is left for the credit to pay. It stays on the account.');
    if (c.onHold && !(await holdState(tx, { ...c, onHold: false })).held) await tx.update(companies).set({ onHold: false, holdReason: null }).where(eq(companies.id, c.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'customer.apply_credit', actorStaffId: actor.staffId, entityType: 'company', entityId: c.id, after: { applied }, ip: ctx.ip });
    return applied;
  }, actor.organisationId);
}

/** The Owner or Accountant releases a hold (credit.release), logged; it lasts the set number of days. */
export async function releaseHold(actor: Actor, companyId: number, note: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'credit.release');
  if (!note.trim()) fail('Say why the hold is released.');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(companies).where(eq(companies.id, companyId)).for('update');
    if (!c) fail('Account not found.');
    const until = addDays(diliDay(), await settingNumber(tx, 'credit_hold_release_days', 7));
    await tx.update(companies).set({ onHold: false, releasedBy: actor.staffId, releasedAt: new Date(), holdOverrideUntil: until }).where(eq(companies.id, companyId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'credit.release', actorStaffId: actor.staffId, entityType: 'company', entityId: companyId, before: { onHold: c.onHold, reason: c.holdReason }, after: { until, note }, ip: ctx.ip });
    return until;
  }, actor.organisationId);
}

/** Nightly: holds accounts that are overdue or over their limit and tells the Owner and Accountant. */
export async function runCreditHold(tx: Tx, organisationId: number, today = diliDay()) {
  const held: string[] = [];
  for (const c of await tx.select().from(companies).where(eq(companies.status, 'approved'))) {
    const h = await holdState(tx, c, today);
    if (h.held && !c.onHold) {
      await tx.update(companies).set({ onHold: true, holdReason: h.reason, heldAt: new Date() }).where(eq(companies.id, c.id));
      await writeAudit(tx, { organisationId, action: 'credit.hold', entityType: 'company', entityId: c.id, after: { reason: h.reason } });
      held.push(`${c.name}: ${h.reason}`);
    }
  }
  if (held.length) await notify(tx, organisationId, await staffWithRoles(tx, ['owner', 'accountant']), { type: 'credit.hold', title: `${held.length} account${held.length === 1 ? '' : 's'} put on credit hold`, body: held.slice(0, 5).join('; '), href: '/staff/accounts' });
  return held;
}

export type StatementRow = { date: string; type: 'invoice' | 'credit_note' | 'payment'; number: string; detail: string; debit: number; credit: number; balance: number };

/** A customer statement: opening balance, every document in the range, running balance. */
export async function statement(tx: Tx, companyId: number, from: string, to: string) {
  const docs = rowsOf<Omit<StatementRow, 'balance'>>(await tx.execute(sql`
    select to_char(issued_on, 'YYYY-MM-DD') as date, 'invoice' as type, number, coalesce(customer_po, '') as detail, total_cents as debit, 0 as credit from invoices where company_id = ${companyId} and status <> 'void'
    union all select to_char(issued_on, 'YYYY-MM-DD'), 'credit_note', number, reason, 0, amount_cents from credit_notes where company_id = ${companyId}
    union all select to_char(received_on, 'YYYY-MM-DD'), 'payment', number, concat_ws(' ', method, reference), 0, amount_cents from customer_payments where company_id = ${companyId}
    order by 1, 3`));
  let opening = 0;
  const rows: StatementRow[] = [];
  let bal = 0;
  for (const d of docs) {
    const delta = Number(d.debit) - Number(d.credit);
    if (d.date < from) { opening += delta; bal = opening; continue; }
    if (d.date > to) continue;
    bal += delta;
    rows.push({ ...d, debit: Number(d.debit), credit: Number(d.credit), balance: bal });
  }
  return { opening, rows, closing: bal };
}

/** Aged receivables: open invoice balances by how overdue they are, less unallocated credits per account. */
export async function agedReceivables(tx: Tx, asOf = diliDay()) {
  const open = await tx.select({ i: invoices, name: companies.name, code: companies.code }).from(invoices).innerJoin(companies, eq(companies.id, invoices.companyId))
    .where(and(inArray(invoices.status, ['open', 'part_paid']), sql`${invoices.issuedOn} <= ${asOf}`)).orderBy(asc(companies.name));
  const out = new Map<number, { companyId: number; company: string; code: string; total: number; unallocated: number } & Aged>();
  for (const { i, name, code } of open) {
    const row = out.get(i.companyId) ?? { companyId: i.companyId, company: name, code, total: 0, unallocated: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
    const left = i.totalCents - i.paidCents;
    row[bucketOf(i.dueOn, asOf)] += left;
    row.total += left;
    out.set(i.companyId, row);
  }
  const balances = await balancesOf(tx, [...out.keys()]); // one query, not one per company (finding 9)
  for (const row of out.values()) row.unallocated = row.total - (balances.get(row.companyId) ?? 0);
  return [...out.values()];
}

export async function companyWithDocs(tx: Tx, id: number) {
  const [c] = await tx.select().from(companies).where(eq(companies.id, id));
  if (!c) return null;
  const inv = await tx.select().from(invoices).where(eq(invoices.companyId, id)).orderBy(desc(invoices.id)).limit(100);
  const cns = await tx.select().from(creditNotes).where(eq(creditNotes.companyId, id)).orderBy(desc(creditNotes.id)).limit(50);
  const pays = await tx.select().from(customerPayments).where(eq(customerPayments.companyId, id)).orderBy(desc(customerPayments.id)).limit(50);
  return { company: c, invoices: inv, creditNotes: cns, payments: pays, balance: await balanceOf(tx, id), hold: await holdState(tx, c) };
}
