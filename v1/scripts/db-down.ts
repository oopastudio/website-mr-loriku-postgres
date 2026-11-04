// Rolls back the most recently applied migration (brief A1.6: every migration has a tested down path).
//
//   npm run db:down            -> main database
//   npm run db:down -- staging -> staging database
//
// Runs lib/db/migrations/down/<tag>.sql in one transaction (PostgreSQL DDL is transactional) and removes
// the migration's row from drizzle's journal table, so `npm run db:migrate` can apply it again.
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

config({ path: '.env.local' });

const staging = process.argv.includes('staging');
const url = staging ? process.env.STAGING_MIGRATION_DATABASE_URL : process.env.MIGRATION_DATABASE_URL;
if (!url) throw new Error(`${staging ? 'STAGING_' : ''}MIGRATION_DATABASE_URL is not set`);

const dir = path.join(process.cwd(), 'lib/db/migrations');
const journal = JSON.parse(fs.readFileSync(path.join(dir, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] };

async function main() {
  const sql = postgres(url!, { max: 1 });
  try {
    const [last] = await sql<{ created_at: string }[]>`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`;
    if (!last) return console.log('No migrations applied.');
    const entry = journal.entries.find((e) => String(e.when) === String(last.created_at));
    if (!entry) throw new Error(`Applied migration ${last.created_at} is not in the journal`);
    const downFile = path.join(dir, 'down', `${entry.tag}.sql`);
    if (!fs.existsSync(downFile)) throw new Error(`No down migration for ${entry.tag} (expected ${downFile})`);
    await sql.begin(async (tx) => {
      await tx.unsafe(fs.readFileSync(downFile, 'utf8'));
      await tx`delete from drizzle.__drizzle_migrations where created_at = ${last.created_at}`;
    });
    console.log(`Rolled back ${entry.tag} on ${staging ? 'staging' : 'main'}`);
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
