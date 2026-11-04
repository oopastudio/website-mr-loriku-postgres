import 'server-only';
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

// Database access. The site connects as the restricted app role (DATABASE_URL), so row-level security
// applies: every query must run inside withOrg(), which sets the organisation for that transaction.
// Outside withOrg() the tables look empty (the policies fail closed).

const g = globalThis as typeof globalThis & { __mlSql?: ReturnType<typeof postgres> };

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function getDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  g.__mlSql ??= postgres(url, { max: 10 });
  return drizzle(g.__mlSql, { schema });
}

/** The organisation this site serves (single organisation at launch; brief A4.7). */
export function currentOrgId(): number {
  const id = Number(process.env.ORGANISATION_ID ?? 1);
  if (!Number.isInteger(id) || id <= 0) throw new Error('ORGANISATION_ID must be a positive integer');
  return id;
}

/** Runs `fn` in one transaction scoped to an organisation (row-level security). */
export async function withOrg<T>(fn: (tx: Tx) => Promise<T>, orgId = currentOrgId()): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${String(orgId)}, true)`);
    return fn(tx);
  });
}
