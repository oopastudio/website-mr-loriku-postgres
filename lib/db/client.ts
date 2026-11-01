import 'server-only';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

// One connection pool per server process (kept on globalThis so dev hot reloads don't open new pools).
const g = globalThis as typeof globalThis & { __mlSql?: ReturnType<typeof postgres> };

export function getDb() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  g.__mlSql ??= postgres(url, { max: 5 });
  return drizzle(g.__mlSql, { schema });
}
