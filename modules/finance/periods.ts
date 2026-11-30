// Month locks for dated entries made in the back office (spec section 12). The till has its own rule: work done
// in a month that has since been closed is posted today and flagged (modules/sales/service.ts).
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { periodLocks } from './schema';

/** Refuses a date (YYYY-MM-DD) that falls in a closed month. */
export async function requireOpenPeriod(tx: Tx, organisationId: number, day: string, fail: (m: string) => never) {
  const period = day.slice(0, 7);
  const [r] = await tx.select({ s: periodLocks.status }).from(periodLocks).where(and(eq(periodLocks.organisationId, organisationId), eq(periodLocks.period, period)));
  if (r?.s === 'closed') fail(`${period} is closed. Date it in an open month, or ask the Owner to reopen ${period}.`);
}
