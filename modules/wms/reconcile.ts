// Daily reconciliation with the Branditall warehouse (phase 2): a report only, nothing is changed.
//
//   orders   every open order to the warehouse, its status here against the WMS's (GET /api/v1/orders/{po}): an order
//            the WMS cancelled or shipped that this side doesn't know about means a webhook was missed
//   transit  in transit (1310) per PO: the WMS cost of what shipped less what receipts took out. Not zero = goods on
//            the way, or a receipt still to record. All POs together should match the 1310 balance in Xero.
//
// Run by the worker once a day (wms.reconcile, queued by runDailyJobs) and by `npm run wms:reconcile`.

import { sql } from 'drizzle-orm';
import { rowsOf, withOrg } from '@/lib/db/client';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { wmsConfig } from './config';
import { getOrder, WmsError, type Fetch } from './client';

export type OrderCheck = { po: string; poStatus: string; status: string; wmsStatus: string | null; issue: string | null };
export type TransitRow = { po: string; poStatus: string; shippedOn: string | null; shippedCents: number; receivedCents: number; balanceCents: number };

/** The local status a WMS status agrees with. */
function issueFor(local: { status: string; poStatus: string; lastError: string | null }, remote: string | null): string | null {
  if (local.status === 'error') return `The warehouse refused the order: ${local.lastError ?? 'no reason given'}`;
  if (remote === null) return local.status === 'pending' ? null : 'The warehouse has no such order.';
  if (remote === 'CANCELLED' && local.status !== 'cancelled') return 'Cancelled in the warehouse but not here (order.cancelled missed?).';
  if (['SHIPPED', 'DELIVERED'].includes(remote) && local.status !== 'shipped') return 'Shipped by the warehouse but not here (replenishment.shipped missed? Check the webhook endpoint subscribes to it by name).';
  if (local.status === 'cancelled' && remote !== 'CANCELLED') return `Cancelled here but ${remote} in the warehouse.`;
  if (local.status === 'shipped' && !['SHIPPED', 'DELIVERED'].includes(remote)) return `Shipped here but ${remote} in the warehouse.`;
  return null;
}

export async function reconcileWms(organisationId: number, f: Fetch = fetch) {
  const config = wmsConfig();
  const { open, transit } = await withOrg(async (tx) => ({
    open: rowsOf<{ po: string; po_status: string; status: string; last_error: string | null }>(await tx.execute(sql`
      select wo.external_order_id as po, po.status as po_status, wo.status, wo.last_error from wms_orders wo join purchase_orders po on po.id = wo.po_id
      where wo.organisation_id = ${organisationId} and (wo.status in ('pending', 'sent', 'error') or (wo.status = 'shipped' and po.status in ('ordered', 'partially_received')))
      order by wo.id`)),
    transit: rowsOf<{ po: string; po_status: string; shipped_on: string | null; shipped: number; received: number }>(await tx.execute(sql`
      select po.number as po, po.status as po_status, to_char(wo.shipped_at + interval '9 hours', 'YYYY-MM-DD') as shipped_on,
        (select coalesce(sum(pl.wms_cost_cents), 0) from po_lines pl where pl.po_id = po.id) as shipped,
        (select coalesce(sum(coalesce(rl.wms_value_cents, 0) + coalesce(rl.wms_loss_cents, 0)), 0) from receipt_lines rl join receipts r on r.id = rl.receipt_id where r.po_id = po.id) as received
      from wms_orders wo join purchase_orders po on po.id = wo.po_id where wo.organisation_id = ${organisationId} and wo.status = 'shipped' order by wo.shipped_at`)),
  }), organisationId);

  const orders: OrderCheck[] = [];
  for (const o of open) {
    let remote: string | null = null;
    let issue: string | null;
    if (!config) issue = 'The warehouse isn’t set up on this server (WMS_API_URL, WMS_API_KEY).';
    else {
      try {
        remote = (await getOrder({ config, fetch: f }, config.channel, o.po)).status;
        issue = issueFor({ status: o.status, poStatus: o.po_status, lastError: o.last_error }, remote);
      } catch (e) {
        issue = e instanceof WmsError && e.code === 'notFound' ? issueFor({ status: o.status, poStatus: o.po_status, lastError: o.last_error }, null) : `Couldn’t ask the warehouse: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    orders.push({ po: o.po, poStatus: o.po_status, status: o.status, wmsStatus: remote, issue });
  }
  const rows: TransitRow[] = transit.map((t) => ({ po: t.po, poStatus: t.po_status, shippedOn: t.shipped_on, shippedCents: Number(t.shipped), receivedCents: Number(t.received), balanceCents: Number(t.shipped) - Number(t.received) }));
  return { orders, transit: rows.filter((r) => r.balanceCents !== 0), transitTotalCents: rows.reduce((n, r) => n + r.balanceCents, 0), fullyReceivedNotZero: rows.filter((r) => r.balanceCents !== 0 && ['received', 'closed'].includes(r.poStatus)) };
}

/** The worker's daily run: the Owner and the Accountant hear about mismatches only. */
export async function reconcileAndNotify(organisationId: number, f: Fetch = fetch) {
  const r = await reconcileWms(organisationId, f);
  const issues = r.orders.filter((o) => o.issue);
  if (issues.length || r.fullyReceivedNotZero.length) {
    await withOrg(async (tx) => notify(tx, organisationId, await staffWithRoles(tx, ['owner', 'accountant']), {
      type: 'wms.reconcile', title: `Warehouse check: ${issues.length} order${issues.length === 1 ? '' : 's'} to look at${r.fullyReceivedNotZero.length ? `, ${r.fullyReceivedNotZero.length} received with in transit not zero` : ''}`,
      body: [...issues.slice(0, 5).map((o) => `${o.po}: ${o.issue}`), ...r.fullyReceivedNotZero.slice(0, 3).map((t) => `${t.po}: $${(t.balanceCents / 100).toFixed(2)} left in transit`)].join(' · '),
      href: '/staff/settings/wms',
    }), organisationId);
  }
  return r;
}
