import 'server-only';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema';
export { rowsOf, affectedRows, insertId } from './mysql-result';

// Database access (MySQL / MariaDB showcase build, m8). There is no row-level security in MySQL; the site
// serves one organisation (ORGANISATION_ID), and every table that has organisation_id is filtered by the
// queries themselves. withOrg() is kept as the single entry point: it runs `fn` in one transaction.

const g = globalThis as typeof globalThis & { __mlPool?: mysql.Pool };

export type Db = MySql2Database<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

// Locally MYSQL_DATABASE_URL lets this branch sit beside the Postgres DATABASE_URL in .env.local; on the host only DATABASE_URL is set.
export function pool(url = process.env.MYSQL_DATABASE_URL || process.env.DATABASE_URL): mysql.Pool {
  if (!url) throw new Error('DATABASE_URL is not set');
  const p = mysql.createPool({
    uri: url,
    connectionLimit: 10,
    timezone: 'Z', // dates are stored and read as UTC
    decimalNumbers: true, // SUM()/AVG() come back as numbers, as they did from Postgres casts
    supportBigNumbers: true,
    dateStrings: ['DATE'], // DATE columns stay 'YYYY-MM-DD' strings
    multipleStatements: false,
  });
  // NOW() and CURRENT_TIMESTAMP defaults in UTC too, whatever the server's own time zone is
  p.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));
  return p;
}

export function getDb(): Db {
  g.__mlPool ??= pool();
  return drizzle(g.__mlPool, { schema, mode: 'default' });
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
