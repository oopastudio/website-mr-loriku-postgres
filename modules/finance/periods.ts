// Month locks for dated entries made in the back office (spec section 12). The till has its own rule: work done
// in a month that has since been closed is posted today and flagged (modules/sales/service.ts).
import { and, eq, sql } from 'drizzle-orm';
import { rowsOf, type Tx } from '@/lib/db/client';
import { creditNotes, customerPayments, invoices } from '@/modules/customers/schema';
import { supplierBills, supplierPayments } from '@/modules/purchasing/schema';
import { orders, payments } from '@/modules/sales/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { periodLocks } from './schema';

/** Refuses a date (YYYY-MM-DD) that falls in a closed month. */
export async function requireOpenPeriod(tx: Tx, organisationId: number, day: string, fail: (m: string) => never) {
  const period = day.slice(0, 7);
  const [r] = await tx.select({ s: periodLocks.status }).from(periodLocks).where(and(eq(periodLocks.organisationId, organisationId), eq(periodLocks.period, period)));
  if (r?.s === 'closed') fail(`${period} is closed. Date it in an open month, or ask the Owner to reopen ${period}.`);
}

/** How far back a back-office entry may be dated. Older dates are almost always a mistyped year, and a month
 *  that old drops out of the Closing months list and the monthly exports (QA loop 2026-12-03, L1 F-1). */
export const OLDEST_DAYS_BACK = 366;
export const oldestDay = (today = diliDay()) => addDays(today, -OLDEST_DAYS_BACK);

/** Refuses a date (YYYY-MM-DD) more than a year back (QA loop 2026-12-03, L1 F-1). */
export function requireRecentDay(day: string, fail: (m: string) => never) {
  if (day < oldestDay()) fail('That date is more than a year ago. Check the year you typed.');
}

/** Months before `period` (YYYY-MM) that hold invoices, credit notes, receipts, bills or supplier payments, so the
 *  Closing months page can list them even when they are older than its usual 13 months (QA loop 2026-12-03, L1 F-1).
 *  Sales and their payments count too: a till with a wrong clock posted some into old months (QA loop 2026-12-03, TF2-4). */
export async function olderMonthsWithPostings(tx: Tx, period: string): Promise<string[]> {
  const before = `${period}-01`;
  const rows = rowsOf<{ p: string }>(await tx.execute(sql`
    select distinct p from (
      select to_char(${invoices.issuedOn}, 'YYYY-MM') as p from ${invoices} where ${invoices.issuedOn} < ${before}
      union select to_char(${creditNotes.issuedOn}, 'YYYY-MM') from ${creditNotes} where ${creditNotes.issuedOn} < ${before}
      union select to_char(${customerPayments.receivedOn}, 'YYYY-MM') from ${customerPayments} where ${customerPayments.receivedOn} < ${before}
      union select to_char(${supplierBills.billDate}, 'YYYY-MM') from ${supplierBills} where ${supplierBills.billDate} < ${before}
      union select to_char(${supplierPayments.paidOn}, 'YYYY-MM') from ${supplierPayments} where ${supplierPayments.paidOn} < ${before}
      union select to_char(${orders.createdAt} + interval '9 hours', 'YYYY-MM') from ${orders} where ${orders.training} = false and ${orders.createdAt} + interval '9 hours' < ${before}
      union select to_char(${payments.createdAt} + interval '9 hours', 'YYYY-MM') from ${payments} where ${payments.createdAt} + interval '9 hours' < ${before}
    ) m order by p desc`));
  return rows.map((r) => String(r.p)).filter((p) => /^\d{4}-\d{2}$/.test(p));
}
