import 'server-only';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { datesAsText, pgOptions } from './result';
export { rowsOf, affectedRows } from './result';

// Database access (PostgreSQL). The site serves one organisation (ORGANISATION_ID), and every table that
// has organisation_id is filtered by the queries themselves. withOrg() is kept as the single entry point:
// it runs `fn` in one transaction.

const g = globalThis as typeof globalThis & { __mlSql?: ReturnType<typeof postgres>; __mlDb?: Db };

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function connect(url = process.env.DATABASE_URL, max = 10): ReturnType<typeof postgres> {
  if (!url) throw new Error('DATABASE_URL is not set');
  return postgres(url, { max, ...pgOptions });
}

export function getDb(): Db {
  if (!g.__mlDb) {
    g.__mlSql ??= connect();
    g.__mlDb = drizzle(g.__mlSql, { schema });
    datesAsText(g.__mlSql);
  }
  return g.__mlDb;
}

/** The organisation this site serves (single organisation at launch; brief A4.7). */
export function currentOrgId(): number {
  const id = Number(process.env.ORGANISATION_ID ?? 1);
  if (!Number.isInteger(id) || id <= 0) throw new Error('ORGANISATION_ID must be a positive integer');
  return id;
}

/** Runs `fn` in one transaction for the organisation this site serves. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function withOrg<T>(fn: (tx: Tx) => Promise<T>, orgId = currentOrgId()): Promise<T> {
  return getDb().transaction(async (tx) => fn(tx));
}
