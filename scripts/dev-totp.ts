// Development helper: prints the current two-factor code for each seeded test account and the local copies of the live demo accounts
// (scripts/seed.ts TEST_STAFF), so you can sign in as any role without six authenticator entries.
//   npm run dev:totp
// Refused in production. Real staff use their own authenticator app.
import { config } from 'dotenv';
import { sql } from 'drizzle-orm';
import { connect, rowsOf } from './db';
import { decrypt } from '../lib/crypto';
import { totpFor } from '../modules/identity/passwords';

config({ path: '.env.local' });

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Not available in production.');
  const { pool, db } = connect();
  const rows = rowsOf<{ code: string; email: string; totp_secret: string }>(await db.execute(sql`
    select code, email, totp_secret from staff where (email like '%@mrloriku.test' or email like 'demo.%@mrloriku.oopa.site') and totp_secret is not null and status = 'active' order by code`));
  const left = 30 - (Math.floor(Date.now() / 1000) % 30);
  for (const r of rows) console.log(`${r.code}  ${r.email.padEnd(36)} ${totpFor(decrypt(r.totp_secret), r.email).generate()}`);
  console.log(`\nCodes change in ${left}s.`);
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
