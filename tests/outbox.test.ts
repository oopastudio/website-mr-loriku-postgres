import { eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { backoffSeconds, enqueue, processBatch, type Handler } from '@/lib/outbox';
import { outbox } from '@/lib/outbox/schema';
import { ORG, uid } from './helpers';

// Each test uses its own topic and only handles that topic; other rows stay pending for their own handlers.
const read = (id: number) => withOrg(async (tx) => (await tx.select().from(outbox).where(eq(outbox.id, id)))[0]);
const makeDue = (id: number) => withOrg((tx) => tx.update(outbox).set({ runAfter: sql`now() - interval '1 second'` }).where(eq(outbox.id, id)));

describe('outbox', () => {
  beforeEach(async () => {
    // Park rows left by other runs so batches only see this test's messages
    await withOrg((tx) => tx.update(outbox).set({ runAfter: sql`now() + interval '1 day'` }).where(inArray(outbox.status, ['pending'])));
  });

  it('a message enqueued in a rolled-back transaction is never sent', async () => {
    const topic = `test.${uid()}`;
    await expect(withOrg(async (tx) => { await enqueue(tx, ORG, topic, {}); throw new Error('rollback'); })).rejects.toThrow('rollback');
    const rows = await withOrg((tx) => tx.select().from(outbox).where(eq(outbox.topic, topic)));
    expect(rows).toHaveLength(0);
  });

  it('a delivered message is marked sent', async () => {
    const topic = `test.${uid()}`;
    const id = await withOrg((tx) => enqueue(tx, ORG, topic, { to: 'x' }));
    const seen: unknown[] = [];
    const r = await processBatch(withOrg, { [topic]: async (m) => void seen.push(m.payload) });
    expect(r.sent).toBeGreaterThanOrEqual(1);
    expect(seen).toContainEqual({ to: 'x' });
    expect((await read(id)).status).toBe('sent');
  });

  it('a failing message is retried with backoff, then marked dead after max attempts', async () => {
    const topic = `test.${uid()}`;
    const id = await withOrg((tx) => enqueue(tx, ORG, topic, {}, { maxAttempts: 3 }));
    const failing: Record<string, Handler> = { [topic]: async () => { throw new Error('provider down'); } };

    await processBatch(withOrg, failing);
    let row = await read(id);
    expect(row).toMatchObject({ status: 'pending', attempts: 1, lastError: 'provider down' });
    expect(row.runAfter.getTime()).toBeGreaterThan(Date.now() + (backoffSeconds(1) - 5) * 1000);

    await makeDue(id);
    await processBatch(withOrg, failing);
    expect((await read(id)).attempts).toBe(2);

    await makeDue(id);
    await processBatch(withOrg, failing);
    row = await read(id);
    expect(row).toMatchObject({ status: 'dead', attempts: 3 });
  });

  it('two workers never claim the same message', async () => {
    const topic = `test.${uid()}`;
    await withOrg(async (tx) => { for (let i = 0; i < 10; i++) await enqueue(tx, ORG, topic, { i }); });
    const seen: number[] = [];
    const h: Record<string, Handler> = { [topic]: async (m) => { seen.push((m.payload as { i: number }).i); } };
    await Promise.all([processBatch(withOrg, h, 10), processBatch(withOrg, h, 10)]);
    expect(seen.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
