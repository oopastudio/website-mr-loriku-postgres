import { describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { idempotent, IdempotencyConflict } from '@/lib/idempotency';
import { ORG, uid } from './helpers';

describe('idempotency', () => {
  it('a replay returns the stored result without running the write again', async () => {
    const key = uid();
    let runs = 0;
    const call = () => withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, { total: 1200 }, async () => ({ id: ++runs })));
    const first = await call();
    const second = await call();
    expect(first).toEqual({ result: { id: 1 }, replayed: false });
    expect(second).toEqual({ result: { id: 1 }, replayed: true });
    expect(runs).toBe(1);
  });

  it('two concurrent requests with one key run the write once', async () => {
    const key = uid();
    let runs = 0;
    const call = () => withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, { a: 1 }, async () => ({ id: ++runs })));
    const [a, b] = await Promise.all([call(), call()]);
    expect(runs).toBe(1);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(a.result).toEqual(b.result);
  });

  it('the same key with a different request is rejected', async () => {
    const key = uid();
    await withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, { total: 1 }, async () => 'ok'));
    await expect(withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, { total: 2 }, async () => 'ok'))).rejects.toThrow(IdempotencyConflict);
  });

  it('a failed write releases the key so a retry can run', async () => {
    const key = uid();
    await expect(withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, {}, async () => { throw new Error('boom'); }))).rejects.toThrow('boom');
    const r = await withOrg((tx) => idempotent(tx, ORG, 'test.sale', key, {}, async () => 'ok'));
    expect(r).toEqual({ result: 'ok', replayed: false });
  });
});
