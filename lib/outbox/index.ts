// Outbox and job queue (brief A4.5). enqueue() inside the transaction that causes the side effect;
// processBatch() (run by scripts/worker.ts) claims ready rows with FOR UPDATE SKIP LOCKED, so several
// workers can run safely, calls the topic's handler and retries failures with exponential backoff.

import { sql } from 'drizzle-orm';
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
    .returning({ id: outbox.id });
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
    const rows = (await tx.execute(sql`
      update outbox set status = 'processing', locked_at = now(), attempts = attempts + 1
      where id in (
        select id from outbox
        where (status = 'pending' and run_after <= now())
           or (status = 'processing' and locked_at < now() - interval '10 minutes')
        order by id
        limit ${limit}
        for update skip locked
      )
      returning id, organisation_id, topic, payload, attempts, max_attempts`)) as unknown as {
      id: number; organisation_id: number; topic: string; payload: unknown; attempts: number; max_attempts: number;
    }[];
    return rows.map((r) => ({ id: Number(r.id), organisationId: Number(r.organisation_id), topic: r.topic, payload: r.payload, attempts: r.attempts, maxAttempts: r.max_attempts }));
  });

  const result = { sent: 0, retried: 0, dead: 0 };
  for (const msg of claimed) {
    const handler = handlers[msg.topic];
    try {
      if (!handler) throw new Error(`No handler for topic "${msg.topic}"`);
      await handler(msg);
      await runInOrg((tx) => tx.execute(sql`update outbox set status = 'sent', processed_at = now(), last_error = null where id = ${msg.id}`));
      result.sent++;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (msg.attempts >= msg.maxAttempts) {
        await runInOrg((tx) => tx.execute(sql`update outbox set status = 'dead', processed_at = now(), last_error = ${error} where id = ${msg.id}`));
        result.dead++;
      } else {
        const wait = backoffSeconds(msg.attempts);
        await runInOrg((tx) =>
          tx.execute(sql`update outbox set status = 'pending', locked_at = null, last_error = ${error},
                         run_after = now() + make_interval(secs => ${wait}) where id = ${msg.id}`),
        );
        result.retried++;
      }
    }
  }
  return result;
}
