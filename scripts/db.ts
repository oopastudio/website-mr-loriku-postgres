// Database connection for the command-line scripts (PostgreSQL). Same settings as lib/db/client.ts, which
// the scripts run without the react-server condition can't import ('server-only'). Scripts that change the
// schema or load data use MIGRATION_DATABASE_URL when it is set; with "staging", STAGING_MIGRATION_DATABASE_URL
// or STAGING_DATABASE_URL.
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../lib/db/schema';
import { datesAsText, pgOptions } from '../lib/db/result';
export { rowsOf, affectedRows } from '../lib/db/result';

export function databaseUrl(staging = false): string {
  const url = staging
    ? process.env.STAGING_MIGRATION_DATABASE_URL || process.env.STAGING_DATABASE_URL
    : process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error(`${staging ? 'STAGING_MIGRATION_DATABASE_URL / STAGING_DATABASE_URL' : 'MIGRATION_DATABASE_URL / DATABASE_URL'} is not set (see .env.local)`);
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('The database URL is not a postgres:// URL (this build runs on PostgreSQL)');
  return url;
}

export function connect(staging = false) {
  const pool = postgres(databaseUrl(staging), { max: 1, ...pgOptions });
  const db: PostgresJsDatabase<typeof schema> = drizzle(pool, { schema });
  datesAsText(pool as never);
  return { pool, db };
}
