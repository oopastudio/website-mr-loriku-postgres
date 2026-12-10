import { config } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run against a separate PostgreSQL test database (TEST_DATABASE_URL), never the live one.
// Create its tables first: DATABASE_URL=<test url> npx drizzle-kit migrate, then npm run db:seed.
config({ path: '.env.local', quiet: true });
const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } }, // tsconfig keeps JSX for Next; the PDF templates are .tsx
  resolve: {
    alias: {
      '@': root,
      'server-only': path.join(root, 'tests/server-only-stub.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
      MIGRATION_DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
    },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
