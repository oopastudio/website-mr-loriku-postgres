// One-off copy of every table from a Postgres database (the m0–m7 build) into the MySQL showcase database.
//   npx tsx scripts/pg-to-mysql.ts <postgres-url> <mysql-url>
// Both URLs default to .env.local: MIGRATION_DATABASE_URL (owner, so row-level security doesn't hide rows)
// and MYSQL_DATABASE_URL. The MySQL tables must exist already (npx drizzle-kit migrate). Target tables are
// emptied first.
import { config } from 'dotenv';
import { getTableConfig, type MySqlTable } from 'drizzle-orm/mysql-core';
import { is } from 'drizzle-orm';
import { MySqlTable as MySqlTableClass } from 'drizzle-orm/mysql-core';
import mysql from 'mysql2/promise';
import postgres from 'postgres';
import * as schema from '../lib/db/schema';

config({ path: '.env.local', quiet: true });

const pgUrl = process.argv[2] || process.env.MIGRATION_DATABASE_URL;
const myUrl = process.argv[3] || process.env.MYSQL_DATABASE_URL;
if (!pgUrl || !myUrl) throw new Error('Usage: tsx scripts/pg-to-mysql.ts <postgres-url> <mysql-url>');

const day = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  const pg = postgres(pgUrl!, { max: 1, types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } });
  const my = await mysql.createConnection({ uri: myUrl, timezone: 'Z', multipleStatements: false });
  await my.query('SET FOREIGN_KEY_CHECKS = 0');
  const tables = (Object.values(schema) as unknown[]).filter((t) => is(t, MySqlTableClass)) as MySqlTable[];
  let total = 0;
  for (const t of tables) {
    const { name, columns } = getTableConfig(t);
    const exists = await pg`select to_regclass(${'public.' + name}) as r`;
    if (!exists[0].r) { console.log(`skip ${name} (not in Postgres)`); continue; }
    const pgCols = new Set((await pg`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${name}`).map((r) => r.column_name as string));
    const cols = columns.filter((c) => pgCols.has(c.name));
    await my.query(`DELETE FROM \`${name}\``);
    const rows = await pg.unsafe(`select ${cols.map((c) => `"${c.name}"`).join(', ')} from "${name}"`);
    const values = rows.map((r) => cols.map((c) => {
      const v = r[c.name];
      if (v === null || v === undefined) return null;
      if (c.getSQLType() === 'json') return JSON.stringify(v);
      if (c.getSQLType() === 'date' && v instanceof Date) return day(v);
      if (typeof v === 'bigint') return v.toString();
      return v;
    }));
    for (let i = 0; i < values.length; i += 500) {
      await my.query(`INSERT INTO \`${name}\` (${cols.map((c) => `\`${c.name}\``).join(', ')}) VALUES ?`, [values.slice(i, i + 500)]);
    }
    total += values.length;
    if (values.length) console.log(`${name}: ${values.length}`);
  }
  await my.query('SET FOREIGN_KEY_CHECKS = 1');
  console.log(`Copied ${total} rows into ${tables.length} tables.`);
  await pg.end();
  await my.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
