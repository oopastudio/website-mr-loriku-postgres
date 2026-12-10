import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

config({ path: '.env.local', quiet: true });

// PostgreSQL build. Migrations run as the table owner (MIGRATION_DATABASE_URL), or DATABASE_URL when there is one login.
export default defineConfig({
  dialect: 'postgresql',
  schema: './lib/db/schema.ts',
  out: './lib/db/migrations',
  dbCredentials: { url: (process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL)! },
});
