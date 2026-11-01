// Development helper: prints the current two-factor code for each seeded test account
// (scripts/seed.ts TEST_STAFF), so you can sign in as any role without six authenticator entries.
//   npm run dev:totp
// Refused in production. Real staff use their own authenticator app.
import { config } from 'dotenv';
import postgres from 'postgres';
import { decrypt } from '../lib/crypto';
import { totpFor } from '../modules/identity/passwords';

config({ path: '.env.local' });

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Not available in production.');
  const sql = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1 });
  const rows = await sql<{ code: string; email: string; totp_secret: string }[]>`
    select code, email, totp_secret from staff where email like '%@mrloriku.test' and totp_secret is not null and status = 'active' order by code`;
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  for (const r of rows) console.log(`${r.code}  ${r.email.padEnd(26)} ${totpFor(decrypt(r.totp_secret), r.email).generate()}`);
  console.log(`\nCodes change in ${left}s.`);
  await sql.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
