// Idempotent writes (brief A4.2). Wrap a write in idempotent(): the first call with a key runs it and
// stores the result in the same transaction; a retry with the same scope and key returns that stored
// result without running the write again (offline tills and network retries never double-post).
// A retry with the same key but a different request body is rejected.

import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { affectedRows } from '../db/mysql-result';
import { idempotencyKeys } from './schema';

export class IdempotencyConflict extends Error {
  readonly status = 409;
  constructor() {
    super('This idempotency key was already used for a different request');
  }
}

const PENDING = { __pending: true };

/** Stable JSON (sorted keys) so the same request always hashes the same. */
function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

export const requestHash = (request: unknown) => createHash('sha256').update(stable(request)).digest('hex');

export async function idempotent<T>(
  tx: Tx,
  organisationId: number,
  scope: string,
  key: string,
  request: unknown,
  run: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  if (!key || key.length > 128) throw new Error('A valid idempotency key (1-128 characters) is required');
  const hash = requestHash(request);
  // Claim the key. If another transaction holds it, this waits for that one to finish, then conflicts.
  // INSERT IGNORE: 0 rows affected when the key already exists (MySQL has no ON CONFLICT ... RETURNING)
  const claimed = affectedRows(
    await tx.insert(idempotencyKeys).ignore().values({ organisationId, scope, key, requestHash: hash, response: PENDING }),
  );

  if (claimed === 0) {
    const [existing] = await tx
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.organisationId, organisationId), eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
    if (existing.requestHash !== hash) throw new IdempotencyConflict();
    return { result: existing.response as T, replayed: true };
  }

  const result = await run();
  await tx
    .update(idempotencyKeys)
    .set({ response: (result ?? null) as object })
    .where(and(eq(idempotencyKeys.organisationId, organisationId), eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  return { result, replayed: false };
}
