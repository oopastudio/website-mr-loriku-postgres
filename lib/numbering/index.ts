// Numbering service (spec "Naming and numbering" + section 12; brief A4.8). One place that turns a
// series into the next readable number, e.g. INV-2026-00042 or PO-26-0137.
//
// allocate() takes the next value with a single upsert that locks the sequence row until the caller's
// transaction ends. A document that rolls back gives its number back, and concurrent callers queue on the
// row, so yearly series (invoices, credit notes, receipts) are gap-free. Till sale numbers are allocated
// on the till itself (each till owns its sequence, so it works offline); formatTillSale() formats them.

import { sql } from 'drizzle-orm';
import { rowsOf } from '../db/mysql-result';

type Ctx = { yyyy: string; yy: string; yymmdd: string; till?: string; country?: string };
type Series = { scope: (c: Ctx) => string; format: (n: number, c: Ctx) => string; gapFree?: boolean };

const pad = (n: number, w: number) => String(n).padStart(w, '0');
const yearly = (c: Ctx) => c.yyyy;

export const SERIES = {
  order: { scope: yearly, format: (n, c) => `ORD-${c.yy}-${pad(n, 5)}` },
  quote: { scope: yearly, format: (n, c) => `QT-${c.yy}-${pad(n, 5)}` },
  invoice: { scope: yearly, format: (n, c) => `INV-${c.yyyy}-${pad(n, 5)}`, gapFree: true },
  credit_note: { scope: yearly, format: (n, c) => `CN-${c.yyyy}-${pad(n, 5)}`, gapFree: true },
  receipt: { scope: yearly, format: (n, c) => `RCPT-${c.yyyy}-${pad(n, 5)}`, gapFree: true },
  return: { scope: yearly, format: (n, c) => `RET-${c.yy}-${pad(n, 5)}` },
  docket: { scope: yearly, format: (n, c) => `DN-${c.yy}-${pad(n, 5)}` },
  purchase_order: { scope: yearly, format: (n, c) => `PO-${c.yy}-${pad(n, 4)}` },
  transfer: { scope: yearly, format: (n, c) => `TR-${c.yy}-${pad(n, 4)}` },
  shipment: { scope: yearly, format: (n, c) => `SHP-${c.yy}-${pad(n, 4)}` },
  stock_count: { scope: yearly, format: (n, c) => `CNT-${c.yy}-${pad(n, 4)}` },
  approval: { scope: yearly, format: (n, c) => `APR-${c.yy}-${pad(n, 5)}` },
  tender: { scope: yearly, format: (n, c) => `TND-${c.yy}-${pad(n, 4)}` },
  job: { scope: yearly, format: (n, c) => `JOB-${c.yy}-${pad(n, 5)}` },
  supplier_bill: { scope: yearly, format: (n, c) => `BILL-${c.yy}-${pad(n, 5)}` },
  supplier_payment: { scope: yearly, format: (n, c) => `PAY-${c.yy}-${pad(n, 5)}` },
  return_to_supplier: { scope: yearly, format: (n, c) => `RTS-${c.yy}-${pad(n, 4)}` },
  cash_session: { scope: (c) => `${c.till}:${c.yymmdd}`, format: (n, c) => `CS-${shortTill(c.till)}-${c.yymmdd}-${pad(n, 2)}` },
  internal_lot: { scope: (c) => c.yymmdd, format: (n, c) => `L-${c.yymmdd}-${pad(n, 2)}` },
  // Master data codes: one running sequence each
  staff: { scope: () => 'all', format: (n) => `EMP-${pad(n, 3)}` },
  customer: { scope: () => 'all', format: (n) => `C-${pad(n, 6)}` },
  business_account: { scope: () => 'all', format: (n) => `B-${pad(n, 4)}` },
  reseller_account: { scope: () => 'all', format: (n) => `RS-${pad(n, 4)}` },
  device: { scope: () => 'all', format: (n) => `DEV-${pad(n, 3)}` },
  supplier: { scope: (c) => c.country ?? 'XX', format: (n, c) => `SUP-${c.country ?? 'XX'}-${pad(n, 3)}` },
} satisfies Record<string, Series>;

export type SeriesKey = keyof typeof SERIES;

/** Shown as T{n} on documents: DIL-01-T1 -> T1. */
function shortTill(till?: string) {
  if (!till) throw new Error('This series needs a till code');
  return till.split('-').pop()!;
}

/** Dates in the shop's time zone (spec: store UTC, display Asia/Dili). */
export function dateParts(at = new Date(), timeZone = 'Asia/Dili'): Pick<Ctx, 'yyyy' | 'yy' | 'yymmdd'> {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { yyyy: p.year, yy: p.year.slice(2), yymmdd: `${p.year.slice(2)}${p.month}${p.day}` };
}

type Executor = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * Allocates the next number in a series inside the caller's transaction (which must be scoped to the
 * organisation with withOrg). Returns the formatted number and the raw sequence value.
 */
export async function allocate(
  tx: Executor,
  organisationId: number,
  series: SeriesKey,
  opts: { at?: Date; till?: string; country?: string } = {},
): Promise<{ number: string; value: number }> {
  const def: Series = SERIES[series];
  const ctx: Ctx = { ...dateParts(opts.at), till: opts.till, country: opts.country };
  const scope = def.scope(ctx);
  // MySQL has no RETURNING: the upsert locks the row until the transaction ends, then we read it back
  await tx.execute(sql`
    insert into number_sequences (organisation_id, series, scope, next_value)
    values (${organisationId}, ${series}, ${scope}, 2)
    on duplicate key update next_value = next_value + 1, updated_at = UTC_TIMESTAMP(3)`);
  const res = rowsOf<{ value: string | number }>(await tx.execute(sql`
    select next_value - 1 as value from number_sequences
    where organisation_id = ${organisationId} and series = ${series} and scope = ${scope}`));
  const value = Number(res[0].value);
  return { number: def.format(value, ctx), value };
}

/** Till sale numbers, allocated on the till: S-{till}-{YY}-{6 digits}. */
export function formatTillSale(till: string, value: number, at = new Date()) {
  return `S-${shortTill(till)}-${dateParts(at).yy}-${pad(value, 6)}`;
}

/** Search accepts a number with or without its prefix and hyphens (spec): compare on this form. */
export function normaliseNumber(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
