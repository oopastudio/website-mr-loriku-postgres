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
  const { sweepApprovals } = await import('../modules/approvals/service');
  const { runDailyJobs } = await import('../modules/reporting/service');
  const orgId = Number(process.env.ORGANISATION_ID ?? 1);
  let lastSweep = 0;
  const once = process.argv.includes('once');
  let stop = false;
  process.on('SIGINT', () => (stop = true));
  process.on('SIGTERM', () => (stop = true));
  console.log(`[worker] started${once ? ' (once)' : ''}`);
  do {
    // Every minute: expire unused approvals, alert the Owner about unanswered ones, run the daily jobs once a day
    if (Date.now() - lastSweep > 60_000) {
      lastSweep = Date.now();
      const a = await sweepApprovals(orgId);
      if (a.expired || a.escalated) console.log(`[worker] approvals: expired ${a.expired}, escalated ${a.escalated}`);
      const daily = await runDailyJobs(orgId);
      if (daily.length) console.log(`[worker] daily: ${daily.join(', ')}`);
    }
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
