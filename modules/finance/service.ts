// Bank transfer matching and the period lock (spec section 12, phase 1).
//
// Matching: a bank transfer taken without proof waits as an "awaiting" payment, with the order number as
// the reference the customer was asked to use. The Accountant imports the bank statement (CSV); lines are
// matched by the order number in the description or reference and the exact amount. Anything else is
// listed for a manual match. Importing the same statement twice adds nothing.

import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { affectedRows, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { money } from '@/lib/format';
import { enqueue } from '@/lib/outbox';
import { normaliseNumber } from '@/lib/numbering';
import { decide, requirePermission, PermissionDenied, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { afterOrderPaid } from '@/modules/orders/checkout';
import { orders, payments } from '@/modules/sales/schema';
import { bankImports, bankLines, periodLocks } from './schema';

export class FinanceError extends Error {
  readonly status = 400;
}

// ---- Period lock ----

const monthOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric', month: '2-digit' }).format(d).slice(0, 7);

export async function isClosed(tx: Tx, organisationId: number, at: Date) {
  const [r] = await tx.select({ s: periodLocks.status }).from(periodLocks).where(and(eq(periodLocks.organisationId, organisationId), eq(periodLocks.period, monthOf(at))));
  return r?.s === 'closed';
}

/** The Accountant or Owner closes a past month. */
export async function closePeriod(actor: Actor, period: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'period.close');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new FinanceError('Choose a month.');
  if (period >= monthOf(new Date())) throw new FinanceError('Only months that have ended can be closed.');
  return withOrg(async (tx) => {
    const [existing] = await tx.select().from(periodLocks).where(eq(periodLocks.period, period));
    if (existing?.status === 'closed') return existing;
    await tx.insert(periodLocks).values({ organisationId: actor.organisationId, period, closedBy: actor.staffId })
      .onDuplicateKeyUpdate({ set: { status: 'closed', closedBy: actor.staffId, closedAt: new Date(), reopenedBy: null, reopenedAt: null, reopenReason: null } });
    const [row] = await tx.select().from(periodLocks).where(and(eq(periodLocks.organisationId, actor.organisationId), eq(periodLocks.period, period)));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'period.close', actorStaffId: actor.staffId, entityType: 'period', entityId: period, ip: ctx.ip });
    return row;
  }, actor.organisationId);
}

/** Only the Owner reopens, with a reason (logged). */
export async function reopenPeriod(actor: Actor, period: string, reason: string, ctx: { ip?: string | null } = {}) {
  if (!actor.roles.some((r) => r.role === 'owner')) throw new PermissionDenied('period.close');
  if (!reason.trim()) throw new FinanceError('Say why the month is being reopened.');
  return withOrg(async (tx) => {
    await tx.update(periodLocks).set({ status: 'reopened', reopenedBy: actor.staffId, reopenedAt: new Date(), reopenReason: reason.trim() }).where(eq(periodLocks.period, period));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'period.reopen', actorStaffId: actor.staffId, entityType: 'period', entityId: period, after: { reason }, ip: ctx.ip });
  }, actor.organisationId);
}

// ---- Bank statements ----

export type StatementLine = { postedOn: string; description: string; reference: string | null; amountCents: number };

/** Reads a bank CSV: needs a date, a description and either an amount or a credit column. Debits are skipped. */
export function parseStatement(csv: string): StatementLine[] {
  const rows = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim()).map(splitCsv);
  if (rows.length < 2) throw new FinanceError('The file has no lines.');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const d = col('date', 'posted', 'tanggal');
  const desc = col('description', 'details', 'narrative', 'keterangan', 'particulars');
  const ref = col('reference', 'ref');
  const credit = col('credit', 'kredit', 'deposit');
  const amount = col('amount', 'jumlah', 'value');
  if (d < 0 || desc < 0 || (credit < 0 && amount < 0)) throw new FinanceError('The file needs Date, Description and Amount (or Credit) columns.');
  const out: StatementLine[] = [];
  for (const r of rows.slice(1)) {
    const raw = (credit >= 0 ? r[credit] : r[amount]) ?? '';
    const cents = Math.round(Number(raw.replace(/[^0-9.\-]/g, '')) * 100);
    if (!Number.isFinite(cents) || cents <= 0) continue;
    const postedOn = toIsoDate(r[d] ?? '');
    if (!postedOn) continue;
    out.push({ postedOn, description: (r[desc] ?? '').trim(), reference: ref >= 0 ? r[ref]?.trim() || null : null, amountCents: cents });
  }
  return out;
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

function toIsoDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); // day first, as Timor-Leste and Indonesian banks print it
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export async function importStatement(actor: Actor, input: { account: string; fileName: string; csv: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'bank.match');
  const account = input.account.trim() || 'Bank';
  const lines = parseStatement(input.csv);
  return withOrg(async (tx) => {
    const [imp] = await tx.insert(bankImports).values({ organisationId: actor.organisationId, account, fileName: input.fileName.slice(0, 255), lines: lines.length, newLines: 0, importedBy: actor.staffId }).$returningId();
    let fresh = 0;
    for (const l of lines) {
      const hash = createHash('sha256').update([account, l.postedOn, l.amountCents, l.description, l.reference ?? ''].join('|')).digest('hex');
      // INSERT IGNORE: a line already imported (same hash) adds nothing
      fresh += affectedRows(await tx.insert(bankLines).ignore().values({ organisationId: actor.organisationId, importId: imp.id, account, lineHash: hash, ...l }));
    }
    const matched = await autoMatch(tx, actor.organisationId);
    await tx.update(bankImports).set({ newLines: fresh, matched }).where(eq(bankImports.id, imp.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'bank.import', actorStaffId: actor.staffId, entityType: 'bank_import', entityId: imp.id, after: { account, lines: lines.length, newLines: fresh, matched }, ip: ctx.ip });
    return { lines: lines.length, newLines: fresh, matched };
  }, actor.organisationId);
}

/** Matches unmatched lines to awaiting transfers by order number in the text and exact amount. */
export async function autoMatch(tx: Tx, organisationId: number): Promise<number> {
  const open = await tx.select().from(bankLines).where(eq(bankLines.status, 'unmatched')).orderBy(asc(bankLines.postedOn));
  if (!open.length) return 0;
  const waiting = await tx.select({ p: payments, number: orders.number }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
    .where(and(eq(payments.status, 'awaiting'), eq(payments.method, 'bank_transfer')));
  let n = 0;
  const taken = new Set<number>();
  for (const line of open) {
    const text = normaliseNumber(`${line.description} ${line.reference ?? ''}`);
    const hit = waiting.find((w) => !taken.has(w.p.id) && w.p.amountCents === line.amountCents && text.includes(normaliseNumber(w.number)));
    if (!hit) continue;
    taken.add(hit.p.id);
    await settle(tx, organisationId, line.id, hit.p.id, null);
    n++;
  }
  return n;
}

/** Marks the line matched, the payment captured, and updates the order; tells the customer. */
async function settle(tx: Tx, organisationId: number, lineId: number | null, paymentId: number, staffId: number | null, reference?: string) {
  if (lineId) return settleLine(tx, organisationId, lineId, [paymentId], staffId);
  return capture(tx, organisationId, null, paymentId, staffId, reference);
}

/** One bank line paying one or more waiting transfers: the amounts must add up exactly (29 Nov test, R2-M7). */
async function settleLine(tx: Tx, organisationId: number, lineId: number, paymentIds: number[], staffId: number | null) {
  const ids = [...new Set(paymentIds)];
  if (!ids.length) throw new FinanceError('Choose the sale or sales this transfer pays.');
  const [line] = await tx.select().from(bankLines).where(eq(bankLines.id, lineId)).for('update');
  if (!line || line.status !== 'unmatched') throw new FinanceError('That bank line is already dealt with.');
  const ps = await tx.select({ p: payments, number: orders.number }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId)).where(inArray(payments.id, ids)).for('update');
  if (ps.length !== ids.length || ps.some((x) => x.p.status !== 'awaiting')) throw new FinanceError('That payment isn’t waiting for a transfer.');
  const total = ps.reduce((n, x) => n + x.p.amountCents, 0);
  if (line.amountCents !== total) throw new FinanceError(`The amounts differ: bank ${money(line.amountCents / 100)}, ${ids.length > 1 ? `${ids.length} sales together` : 'payment'} ${money(total / 100)}.`);
  const others = ps.slice(1).map((x) => x.number);
  await tx.update(bankLines).set({ status: 'matched', paymentId: ps[0].p.id, matchedBy: staffId, matchedAt: new Date(), note: others.length ? `Also pays ${others.join(', ')}` : line.note }).where(eq(bankLines.id, lineId));
  for (const x of ps) await capture(tx, organisationId, lineId, x.p.id, staffId);
}

async function capture(tx: Tx, organisationId: number, lineId: number | null, paymentId: number, staffId: number | null, reference?: string) {
  const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
  if (!p || p.status !== 'awaiting') throw new FinanceError('That payment isn’t waiting for a transfer.');
  await tx.update(payments).set({ status: 'captured', reference: reference ?? p.reference }).where(eq(payments.id, paymentId));
  const [o] = await tx.select().from(orders).where(eq(orders.id, p.orderId)).for('update');
  const [{ paid }] = await tx.select({ paid: sql<number>`coalesce(sum(case when ${payments.status} <> 'awaiting' then ${payments.amountCents} else 0 end), 0)`.mapWith(Number) }).from(payments).where(eq(payments.orderId, o.id));
  const status = paid >= o.totalCents ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid';
  // A till sale completes when paid; a portal order completes when it is handed over (M6)
  const complete = o.channel === 'till' && o.status === 'open' && status === 'paid';
  await tx.update(orders).set({ paidCents: paid, paymentStatus: status, status: complete ? 'completed' : o.status, completedAt: complete ? new Date() : o.completedAt }).where(eq(orders.id, o.id));
  await writeAudit(tx, { organisationId, action: 'bank.match', actorStaffId: staffId, entityType: 'payment', entityId: paymentId, after: { lineId, order: o.number, amountCents: p.amountCents, automatic: staffId == null } });
  if (o.customerEmail) await enqueue(tx, organisationId, 'email.send', { to: o.customerEmail, template: 'payment_received', params: { number: o.number, amount: (p.amountCents / 100).toFixed(2) } });
  if (o.channel !== 'till') await afterOrderPaid(tx, organisationId, o.id);
  if (o.staffId) await notify(tx, organisationId, [o.staffId], { type: 'bank.matched', title: `Transfer received for ${o.number}`, href: `/admin/orders/${o.id}`, refType: 'order', refId: o.id });
}

/** Matches a bank line to one waiting transfer, or to several whose amounts add up to it (29 Nov test, R2-M7). */
export async function matchLine(actor: Actor, lineId: number, paymentId: number | number[]) {
  requirePermission(actor, 'bank.match');
  await withOrg((tx) => settleLine(tx, actor.organisationId, lineId, Array.isArray(paymentId) ? paymentId : [paymentId], actor.staffId), actor.organisationId);
}

/** Matches a bank line to the waiting transfers of the sales typed in (numbers separated by commas or spaces). */
export async function matchLineToSales(actor: Actor, lineId: number, saleNumbers: string) {
  requirePermission(actor, 'bank.match');
  const typed = saleNumbers.split(/[\s,;]+/).map((n) => n.trim()).filter(Boolean);
  const wanted = [...new Set(typed.map(normaliseNumber))];
  if (!wanted.length) throw new FinanceError('Type the sale number, or several separated by commas.');
  await withOrg(async (tx) => {
    const waiting = await tx.select({ id: payments.id, number: orders.number }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .where(and(eq(payments.status, 'awaiting'), eq(payments.method, 'bank_transfer'), inArray(sql`replace(replace(upper(${orders.number}), '-', ''), ' ', '')`, wanted)));
    const found = new Set(waiting.map((w) => normaliseNumber(w.number)));
    const missing = typed.filter((n) => !found.has(normaliseNumber(n)));
    if (missing.length) throw new FinanceError(`No transfer is waiting for ${missing.join(', ')}. Check the number.`);
    await settleLine(tx, actor.organisationId, lineId, waiting.map((w) => w.id), actor.staffId);
  }, actor.organisationId);
}

export class ReusedReference extends FinanceError {}

/** Received outside a statement (e.g. confirmed by phone with the bank). A reference already used on another
 *  transfer is refused unless confirmed: one bank payment can't settle two sales twice (29 Nov test, R2-M7). */
export async function markReceived(actor: Actor, paymentId: number, reference: string, opts: { confirmReused?: boolean } = {}) {
  requirePermission(actor, 'bank.match');
  const ref = reference.trim();
  if (!ref) throw new FinanceError('Add the bank reference.');
  await withOrg(async (tx) => {
    if (!opts.confirmReused) {
      const [used] = await tx.select({ number: orders.number }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
        .where(and(eq(payments.method, 'bank_transfer'), eq(payments.status, 'captured'), sql`${payments.id} <> ${paymentId}`, sql`lower(trim(${payments.reference})) = ${ref.toLowerCase()}`)).limit(1);
      const [line] = used ? [] : await tx.select({ id: bankLines.id }).from(bankLines).where(and(eq(bankLines.status, 'matched'), sql`lower(trim(${bankLines.reference})) = ${ref.toLowerCase()}`)).limit(1);
      if (used) throw new ReusedReference(`Reference ${ref} was already used for ${used.number}. If one transfer paid both, match the bank line to both sales instead; if it really is another payment, confirm and save again.`);
      if (line) throw new ReusedReference(`Reference ${ref} is on a bank line that is already matched. If it really is another payment, confirm and save again.`);
    }
    await settle(tx, actor.organisationId, null, paymentId, actor.staffId, ref);
  }, actor.organisationId);
}

export async function ignoreLine(actor: Actor, lineId: number, note: string) {
  requirePermission(actor, 'bank.match');
  if (!note.trim()) throw new FinanceError('Say why this line is ignored (e.g. not a customer payment).');
  await withOrg(async (tx) => {
    await tx.update(bankLines).set({ status: 'ignored', note: note.trim(), matchedBy: actor.staffId, matchedAt: new Date() }).where(and(eq(bankLines.id, lineId), eq(bankLines.status, 'unmatched')));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'bank.ignore', actorStaffId: actor.staffId, entityType: 'bank_line', entityId: lineId, after: { note } });
  }, actor.organisationId);
}

/** Daily: tell the Accountant about lines unmatched for more than 2 days (spec section 12 notifications). */
export async function alertUnmatched(tx: Tx, organisationId: number) {
  const old = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(bankLines).where(and(eq(bankLines.status, 'unmatched'), sql`${bankLines.postedOn} < DATE(UTC_TIMESTAMP() + INTERVAL 9 HOUR) - INTERVAL 2 DAY`));
  if (!old[0].n) return 0;
  await notify(tx, organisationId, await staffWithRoles(tx, ['accountant', 'owner']), { type: 'bank.unmatched', title: `${old[0].n} bank transfers unmatched for over 2 days`, href: '/admin/finance/bank' });
  return old[0].n;
}

export const canMatch = (a: Actor) => decide(a, 'bank.match').outcome !== 'deny';