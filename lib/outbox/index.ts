// Outbox and job queue (brief A4.5). enqueue() inside the transaction that causes the side effect;
// processBatch() (run by scripts/worker.ts) claims ready rows with FOR UPDATE SKIP LOCKED, so several
// workers can run safely, calls the topic's handler and retries failures with exponential backoff.

import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { outbox } from './schema';

export type OutboxMessage = { id: number; organisationId: number; topic: string; payload: unknown; attempts: number; maxAttempts: number };
export type Handler = (msg: OutboxMessage) => Promise<void>;

export async function enqueue(
  tx: Tx,
  organisationId: number,
  topic: string,
  payload: unknown,
  opts: { runAfter?: Date; maxAttempts?: number } = {},
): Promise<number> {
  const [row] = await tx
    .insert(outbox)
    .values({ organisationId, topic, payload: payload as object, runAfter: opts.runAfter ?? new Date(), maxAttempts: opts.maxAttempts ?? 8 })
    .$returningId();
  return row.id;
}

/** 30 s, 1 min, 2 min ... capped at 1 hour. */
export const backoffSeconds = (attempts: number) => Math.min(3600, 30 * 2 ** Math.max(0, attempts - 1));

type RunInOrg = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/**
 * Claims up to `limit` ready messages, runs their handlers and records the result.
 * A message stuck in "processing" for 10 minutes (worker crashed) is claimed again.
 */
export async function processBatch(runInOrg: RunInOrg, handlers: Record<string, Handler>, limit = 10): Promise<{ sent: number; retried: number; dead: number }> {
  const claimed = await runInOrg(async (tx) => {
    // MySQL has no UPDATE ... RETURNING: lock the ready rows (skipping ones another worker holds), mark them, read them back
    const now = new Date();
    const stale = new Date(now.getTime() - 10 * 60_000);
    const ready = await tx.select({ id: outbox.id }).from(outbox)
      .where(or(and(eq(outbox.status, 'pending'), lte(outbox.runAfter, now)), and(eq(outbox.status, 'processing'), lt(outbox.lockedAt, stale))))
      .orderBy(asc(outbox.id)).limit(limit).for('update', { skipLocked: true });
    if (!ready.length) return [];
    const ids = ready.map((r) => r.id);
    await tx.update(outbox).set({ status: 'processing', lockedAt: now, attempts: sql`${outbox.attempts} + 1` }).where(inArray(outbox.id, ids));
    const rows = await tx.select().from(outbox).where(inArray(outbox.id, ids)).orderBy(asc(outbox.id));
    return rows.map((r) => ({ id: r.id, organisationId: r.organisationId, topic: r.topic, payload: r.payload, attempts: r.attempts, maxAttempts: r.maxAttempts }));
  });

  const result = { sent: 0, retried: 0, dead: 0 };
  for (const msg of claimed) {
    const handler = handlers[msg.topic];
    try {
      if (!handler) throw new Error(`No handler for topic "${msg.topic}"`);
      await handler(msg);
      await runInOrg((tx) => tx.update(outbox).set({ status: 'sent', processedAt: new Date(), lastError: null }).where(eq(outbox.id, msg.id)));
      result.sent++;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (msg.attempts >= msg.maxAttempts) {
        await runInOrg((tx) => tx.update(outbox).set({ status: 'dead', processedAt: new Date(), lastError: error }).where(eq(outbox.id, msg.id)));
        result.dead++;
      } else {
        const wait = backoffSeconds(msg.attempts);
        await runInOrg((tx) =>
          tx.update(outbox).set({ status: 'pending', lockedAt: null, lastError: error, runAfter: new Date(Date.now() + wait * 1000) }).where(eq(outbox.id, msg.id)),
        );
        result.retried++;
      }
    }
  }
  return result;
}
