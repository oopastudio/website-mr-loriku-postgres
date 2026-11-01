// Background worker: sends outbox messages (WhatsApp, email, push, exports) with retries.
//   npm run worker          keeps running, polling every 2 seconds
//   npm run worker -- once  processes what's ready and exits
// On the VPS it runs as its own service next to the website.
import { config } from 'dotenv';
config({ path: '.env.local' });

async function main() {
  const { withOrg } = await import('../lib/db/client');
  const { processBatch } = await import('../lib/outbox');
  const { handlers } = await import('../lib/outbox/handlers');
  const once = process.argv.includes('once');
  let stop = false;
  process.on('SIGINT', () => (stop = true));
  process.on('SIGTERM', () => (stop = true));
  console.log(`[worker] started${once ? ' (once)' : ''}`);
  do {
    const r = await processBatch(withOrg, handlers);
    if (r.sent || r.retried || r.dead) console.log(`[worker] sent ${r.sent}, retried ${r.retried}, dead ${r.dead}`);
    if (!once && !r.sent && !r.retried && !r.dead) await new Promise((res) => setTimeout(res, 2000));
  } while (!once && !stop);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
