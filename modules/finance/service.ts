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
import { oldestDay } from './periods';

export class FinanceError extends Error {
  readonly status = 400;
}

/** A deadlock or lock wait: two tabs (or a double click) saving the same bank line or payment at once. The
 *  database rolled one back; the page says so instead of crashing (QA loop 2026-12-03, L1 F-5). */
export function isLockConflict(e: unknown): boolean {
  // Postgres codes: 40P01 deadlock, 40001 serialization failure, 55P03 lock not available (lock wait timeout)
  for (let x = e as { code?: string; cause?: unknown } | undefined, i = 0; x && i < 4; x = x.cause as typeof x, i++) {
    if (x.code === '40P01' || x.code === '40001' || x.code === '55P03') return true;
  }
  return false;
}
export const LOCK_CONFLICT_MESSAGE = 'Someone else, or another tab, was saving this at the same moment. Check the list below: it may already be done.';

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
      .onConflictDoUpdate({ target: [periodLocks.organisationId, periodLocks.period], set: { status: 'closed', closedBy: actor.staffId, closedAt: new Date(), reopenedBy: null, reopenedAt: null, reopenReason: null } });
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

/** Reads a bank CSV: needs a date, a description and either an amount or a credit column. Debits are skipped.
 *  A row whose date or amount can't be read for certain stops the whole file, naming the rows, rather than
 *  importing a wrong amount or date (QA loop 2026-12-03, L1 F-3). */
export function parseStatement(csv: string): StatementLine[] {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new FinanceError('The file has no lines.');
  // One separator for the whole file, from the header: a semicolon file can then carry 1.234,56 amounts
  const sep = count(lines[0], ';') > count(lines[0], ',') ? ';' : ',';
  const rows = lines.map((l) => splitCsv(l, sep));
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const d = col('date', 'posted', 'tanggal');
  const desc = col('description', 'details', 'narrative', 'keterangan', 'particulars');
  const ref = col('reference', 'ref');
  const credit = col('credit', 'kredit', 'deposit');
  const amount = col('amount', 'jumlah', 'value');
  if (d < 0 || desc < 0 || (credit < 0 && amount < 0)) throw new FinanceError('The file needs Date, Description and Amount (or Credit) columns.');
  const amt = credit >= 0 ? credit : amount;
  const out: StatementLine[] = [];
  const bad: string[] = [];
  const tomorrow = new Date(Date.now() + 33 * 3600_000).toISOString().slice(0, 10); // a day ahead of Dili, for time zones
  const floor = oldestDay();
  rows.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const r = joinThousands(cells, head.length, amt);
    while (r.length > head.length && !r[r.length - 1].trim()) r.pop();
    if (r.length > head.length) { bad.push(`row ${row} (${r.length} columns, the header has ${head.length}; put amounts like 1,234.56 in quotes)`); return; }
    const raw = (r[amt] ?? '').trim();
    if (!raw) return; // a debit, or a balance line
    const cents = parseAmountCents(raw);
    if (cents == null) { bad.push(`row ${row} (amount “${raw}”)`); return; }
    if (cents <= 0) return;
    const rawDate = (r[d] ?? '').trim();
    if (!rawDate) return;
    const postedOn = toIsoDate(rawDate);
    if (!postedOn) { bad.push(`row ${row} (date “${rawDate}”, expected day/month/year)`); return; }
    if (postedOn > tomorrow) { bad.push(`row ${row} (date “${rawDate}” is in the future)`); return; } // (QA loop 2026-12-03, L1 F-17)
    if (postedOn < floor) { bad.push(`row ${row} (date “${rawDate}” is more than a year ago)`); return; } // the payments' floor (QA loop 2026-12-03, TF2-9)
    out.push({ postedOn, description: (r[desc] ?? '').trim(), reference: ref >= 0 ? r[ref]?.trim().slice(0, 200) || null : null, amountCents: cents });
  });
  if (bad.length) throw new FinanceError(`Nothing was imported. Check these rows and import again: ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}.`);
  return out;
}

const count = (s: string, c: string) => s.split(c).length - 1;

/** An unquoted 1,234.56 in a comma file splits into "1" and "234.56": join them back when that is what happened. */
function joinThousands(cells: string[], width: number, at: number): string[] {
  const r = [...cells];
  while (r.length > width && at + 1 < r.length && /^\s*-?\d{1,3}$/.test(r[at]) && /^\d{3}(\.\d+)?\s*$/.test(r[at + 1])) r.splice(at, 2, `${r[at]},${r[at + 1]}`);
  return r;
}

/** Cents from 48.40, 1,234.56, 1.234,56, 48,40, $1,234.56 or (12.00); null when it can't be read for certain. */
export function parseAmountCents(raw: string): number | null {
  let t = raw.replace(/\s|\$|USD/gi, '');
  let sign = 1;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1, -1); }
  if (t.startsWith('-')) { sign = -sign; t = t.slice(1); }
  let n: string;
  if (/^\d+(\.\d{1,2})?$/.test(t)) n = t;
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) n = t.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t) || /^\d{1,3}(\.\d{3}){2,}$/.test(t)) n = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(t)) n = t.replace(',', '.');
  else return null;
  const cents = Math.round(Number(n) * 100);
  return Number.isFinite(cents) && cents < 2_000_000_000 ? sign * cents : null;
}

function splitCsv(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

/** YYYY-MM-DD or day/month/year as Timor-Leste and Indonesian banks print it; null for anything else or an impossible day. */
function toIsoDate(s: string): string | null {
  const t = s.trim();
  let y: number, mo: number, da: number;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/);
  if (m) [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [y, mo, da] = [Number(m[3]), Number(m[2]), Number(m[1])];
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, da));
  if (y < 2000 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== da) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
}

export async function importStatement(actor: Actor, input: { account: string; fileName: string; csv: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'bank.match');
  const account = input.account.trim().slice(0, 60) || 'Bank';
  const lines = parseStatement(input.csv);
  return withOrg(async (tx) => {
    const [imp] = await tx.insert(bankImports).values({ organisationId: actor.organisationId, account, fileName: input.fileName.slice(0, 255), lines: lines.length, newLines: 0, importedBy: actor.staffId }).returning();
    let fresh = 0;
    // Two identical lines in one statement are two real payments (two customers each sending $50 with no
    // reference). The second copy gets its own key, so only lines an earlier import already brought in are
    // skipped (QA loop 2026-12-03, L1 F-2). The first copy keeps the original key, so older imports still match.
    const seen = new Map<string, number>();
    for (const l of lines) {
      const key = [account, l.postedOn, l.amountCents, l.description, l.reference ?? ''].join('|');
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      const hash = createHash('sha256').update(n === 1 ? key : `${key}|#${n}`).digest('hex');
      // ON CONFLICT DO NOTHING: a line already imported (same hash) adds nothing
      fresh += affectedRows(await tx.insert(bankLines).values({ organisationId: actor.organisationId, importId: imp.id, account, lineHash: hash, ...l }).onConflictDoNothing());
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
  if (o.staffId) await notify(tx, organisationId, [o.staffId], { type: 'bank.matched', title: `Transfer received for ${o.number}`, href: `/staff/orders/${o.id}`, refType: 'order', refId: o.id });
}

/** Matches a bank line to one waiting transfer, or to several whose amounts add up to it (29 Nov test, R2-M7). */
export async function matchLine(actor: Actor, lineId: number, paymentId: number | number[]) {
  requirePermission(actor, 'bank.match');
  // Nothing chosen in the form arrives as NaN or 0 (QA loop 2026-12-03, L1 F-17)
  const ids = (Array.isArray(paymentId) ? paymentId : [paymentId]).filter((x) => Number.isInteger(x) && x > 0);
  if (!ids.length) throw new FinanceError('Choose a waiting transfer of the same amount, or type the sale numbers.');
  await withOrg((tx) => settleLine(tx, actor.organisationId, lineId, ids, actor.staffId), actor.organisationId);
}

/** Matches a bank line to the waiting transfers of the sales typed in (numbers separated by commas or spaces). */
export async function matchLineToSales(actor: Actor, lineId: number, saleNumbers: string) {
  requirePermission(actor, 'bank.match');
  const typed = saleNumbers.split(/[\s,;]+/).map((n) => n.trim()).filter(Boolean);
  const wanted = [...new Set(typed.map(normaliseNumber))];
  if (!wanted.length) throw new FinanceError('Type the sale number, or several separated by commas.');
  // A sale typed twice is probably a typo for another sale: say so rather than match quietly (QA loop 2026-12-03, L1 F-17)
  if (wanted.length < typed.length) throw new FinanceError(`A sale number is typed twice. Type each sale once: ${typed.join(', ')}.`);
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
  const old = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(bankLines).where(and(eq(bankLines.status, 'unmatched'), sql`${bankLines.postedOn} < DATE(now() + interval '9 hours') - interval '2 days'`));
  if (!old[0].n) return 0;
  await notify(tx, organisationId, await staffWithRoles(tx, ['accountant', 'owner']), { type: 'bank.unmatched', title: `${old[0].n} bank transfers unmatched for over 2 days`, href: '/staff/finance/bank' });
  return old[0].n;
}

export const canMatch = (a: Actor) => decide(a, 'bank.match').outcome !== 'deny';