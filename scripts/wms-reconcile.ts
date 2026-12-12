// Warehouse reconciliation report (phase 2), on demand: open orders here against the WMS, and in transit (1310)
// per purchase order. Reads only; the worker runs the same check daily and tells the Owner and Accountant.
//
//   npm run wms:reconcile
import { config } from 'dotenv';
config({ path: '.env.local', quiet: true });

async function main() {
  const { currentOrgId } = await import('../lib/db/client');
  const { reconcileWms } = await import('../modules/wms/reconcile');
  const r = await reconcileWms(currentOrgId());
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  console.log(`Open orders to the warehouse: ${r.orders.length}`);
  for (const o of r.orders) console.log(`  ${o.po}  here ${o.status} (PO ${o.poStatus})  WMS ${o.wmsStatus ?? '-'}${o.issue ? `  !! ${o.issue}` : ''}`);
  console.log(`In transit (1310) by purchase order: ${money(r.transitTotalCents)} in all`);
  for (const t of r.transit) console.log(`  ${t.po}  shipped ${t.shippedOn ?? '?'}  ${money(t.shippedCents)} - received ${money(t.receivedCents)} = ${money(t.balanceCents)}${['received', 'closed'].includes(t.poStatus) ? '  !! PO received but not zero' : ''}`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
