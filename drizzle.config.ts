import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

config({ path: '.env.local' });

// MySQL / MariaDB showcase build (m8). The Postgres migrations stay in lib/db/migrations for reference.
export default defineConfig({
  dialect: 'mysql',
  schema: './lib/db/schema.ts',
  out: './lib/db/mysql-migrations',
  dbCredentials: { url: process.env.MYSQL_DATABASE_URL || process.env.DATABASE_URL! },
});
