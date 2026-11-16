// Database connection for the command-line scripts (MySQL / MariaDB showcase build, m8). Same settings as
// lib/db/client.ts, which the scripts run without the react-server condition can't import ('server-only').
// Locally MYSQL_DATABASE_URL wins over DATABASE_URL (which may still hold the Postgres URL); with "staging",
// STAGING_MYSQL_DATABASE_URL or STAGING_DATABASE_URL. There is no separate migration role in MySQL.
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from '../lib/db/schema';
export { rowsOf, affectedRows, insertId } from '../lib/db/mysql-result';

export function databaseUrl(staging = false): string {
  const url = staging
    ? process.env.STAGING_MYSQL_DATABASE_URL || process.env.STAGING_DATABASE_URL
    : process.env.MYSQL_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error(`${staging ? 'STAGING_MYSQL_DATABASE_URL / STAGING_DATABASE_URL' : 'MYSQL_DATABASE_URL / DATABASE_URL'} is not set (see .env.local)`);
  if (!/^(mysql|mariadb):\/\//.test(url)) throw new Error('The database URL is not a mysql:// URL (this build runs on MySQL / MariaDB)');
  return url.replace(/^mariadb:/, 'mysql:');
}

export function connect(staging = false) {
  const pool = mysql.createPool({
    uri: databaseUrl(staging),
    connectionLimit: 1,
    timezone: 'Z',
    decimalNumbers: true,
    supportBigNumbers: true,
    dateStrings: ['DATE'],
  });
  pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'")); // same as lib/db/client.ts
  const db: MySql2Database<typeof schema> = drizzle(pool, { schema, mode: 'default' });
  return { pool, db };
}
