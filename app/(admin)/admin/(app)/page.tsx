import type { Metadata } from 'next';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { isLang, translator } from '@/lib/i18n';
import { auditEvents } from '@/lib/audit/schema';
import { outbox } from '@/lib/outbox/schema';
import { approvalRequests } from '@/modules/approvals/schema';
import { bankLines, periodLocks } from '@/modules/finance/schema';
import { devices, staff, staffSessions } from '@/modules/identity/schema';
import { lotLevels, lots, stockCounts, stockLevels } from '@/modules/inventory/schema';
import { products } from '@/modules/catalogue/schema';
import { cashSessions, orders, payments } from '@/modules/sales/schema';
import { companies, invoices } from '@/modules/customers/schema';
import { purchaseOrders, supplierBills } from '@/modules/purchasing/schema';
import { toReceive } from '@/modules/purchasing/transfers';
import { fmtDate } from './data';

export const metadata: Metadata = { title: 'Dashboard' };

// Role dashboards (spec section 12): each role's home shows its own work. Someone with several roles sees
// each role's section. Every card links to where the work is done.
type Stat = { label: string; value: string; note?: string; href?: string; bad?: boolean };
const money = (c: number) => `$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = sql<number>`count(*)::int`;
const DILI_TODAY = sql`(now() at time zone 'Asia/Dili')::date`;
const isToday = (col: unknown) => sql`(${col} at time zone 'Asia/Dili')::date = ${DILI_TODAY}`;

export default async function Dashboard() {
  const s = await requireStaff();
  const t = translator(isLang(s.staff.language) ? s.staff.language : 'tet');
  const has = (...r: string[]) => s.actor.roles.some((x) => r.includes(x.role));
  const lead = has('owner', 'manager');
  const me = s.staff.id;

  const sections = await withOrg(async (tx) => {
    const out: { label: string; stats: Stat[] }[] = [];
    const one = async (q: Promise<{ v: number }[]>) => Number((await q)[0]?.v ?? 0);
    const realToday = and(eq(orders.training, false), sql`${orders.status} <> 'cancelled'`, isToday(orders.createdAt));

    if (lead) {
      const [today] = await tx.select({ count: n, total: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int`, disc: sql<number>`coalesce(sum(${orders.discountCents}), 0)::int` }).from(orders).where(realToday);
      const pending = await one(tx.select({ v: n }).from(approvalRequests).where(eq(approvalRequests.status, 'pending')));
      const [disc] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${cashSessions.discrepancyCents}), 0)::int` }).from(cashSessions)
        .where(and(eq(cashSessions.training, false), sql`${cashSessions.discrepancyCents} <> 0`, gt(cashSessions.closedAt, sql`now() - interval '7 days'`)));
      const flagged = await one(tx.select({ v: n }).from(orders).where(and(sql`jsonb_array_length(${orders.flags}) > 0`, gt(orders.createdAt, sql`now() - interval '7 days'`))));
      out.push({
        label: 'Today',
        stats: [
          { label: 'Sales today', value: money(today.total), note: `${today.count} sales${today.count ? ` · average ${money(Math.round(today.total / today.count))}` : ''}`, href: '/admin/reports/day' },
          { label: 'Discounts today', value: money(today.disc), href: '/admin/reports' },
          { label: 'Waiting for approval', value: String(pending), note: pending ? 'Requests from the till' : 'Nothing waiting', href: '/admin/approvals', bad: pending > 0 },
          { label: 'Cash differences, 7 days', value: disc.count ? money(disc.sum) : 'None', note: disc.count ? `${disc.count} session${disc.count === 1 ? '' : 's'}` : undefined, href: '/admin/cash-sessions', bad: disc.count > 0 },
          { label: 'Sales flagged, 7 days', value: String(flagged), note: 'Oversold, offline stock conflicts, posted after close', href: '/admin/orders', bad: flagged > 0 },
        ],
      });
    }

    if (has('cashier', 'sales_staff') && !lead) {
      const [mine] = await tx.select({ count: n, total: sql<number>`coalesce(sum(${orders.totalCents}), 0)::int` }).from(orders).where(and(realToday, eq(orders.staffId, me)));
      const waiting = await one(tx.select({ v: n }).from(approvalRequests).where(and(eq(approvalRequests.requestedBy, me), eq(approvalRequests.status, 'pending'))));
      const ready = await one(tx.select({ v: n }).from(approvalRequests).where(and(eq(approvalRequests.requestedBy, me), inArray(approvalRequests.status, ['approved', 'approved_with_changes']))));
      const session = has('cashier') ? (await tx.select({ number: cashSessions.number }).from(cashSessions).where(and(eq(cashSessions.openedBy, me), eq(cashSessions.status, 'open'), eq(cashSessions.training, false))).limit(1))[0] : undefined;
      out.push({
        label: 'My shift',
        stats: [
          { label: 'My sales today', value: money(mine.total), note: `${mine.count} sales`, href: '/admin/orders' },
          { label: 'My requests waiting', value: String(waiting), href: '/admin/approvals' },
          { label: 'Approved, ready to use', value: String(ready), note: ready ? 'Finish them at the till' : undefined, href: '/admin/approvals?show=open' },
          ...(has('cashier') ? [{ label: 'Cash session', value: session ? 'Open' : 'Closed', note: session?.number, href: '/till' }] : []),
        ],
      });
    }

    if (has('logistics', 'manager', 'owner')) {
      const counts = await one(tx.select({ v: n }).from(stockCounts).where(eq(stockCounts.status, 'submitted')));
      const negative = await one(tx.select({ v: n }).from(stockLevels).where(sql`${stockLevels.available} < 0`));
      const expiring = (days: number) => one(tx.select({ v: sql<number>`count(distinct ${lots.id})::int` }).from(lots).innerJoin(lotLevels, eq(lotLevels.lotId, lots.id))
        .where(and(sql`${lots.expiresOn} <= ${DILI_TODAY} + ${days}::int`, sql`${lotLevels.available} + ${lotLevels.onHold} > 0`)));
      const unplaced = await one(tx.select({ v: n }).from(products).where(isNull(products.categoryId)));
      const due = await toReceive(tx);
      const late = due.po.filter((p) => p.expectedOn && p.expectedOn < new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date())).length;
      out.push({
        label: 'Stock',
        stats: [
          { label: 'To receive', value: String(due.po.length + due.tr.length), note: `${due.po.length} purchase order${due.po.length === 1 ? '' : 's'}, ${due.tr.length} transfer${due.tr.length === 1 ? '' : 's'}${late ? ` · ${late} late` : ''}`, href: '/admin/purchasing/orders?status=ordered', bad: late > 0 },
          { label: 'Counts to approve', value: String(counts), href: '/admin/inventory/counts', bad: counts > 0 && lead },
          { label: 'Items below zero', value: String(negative), note: 'Sold more than recorded: count them', href: '/admin/inventory?show=negative', bad: negative > 0 },
          { label: 'Lots expiring in 30 days', value: String(await expiring(30)), note: `${await expiring(90)} within 90 days`, href: '/admin/reports?r=stock' },
          { label: 'Products without a category', value: unplaced.toLocaleString(), href: '/admin/products?category=none' },
        ],
      });
    }

    if (has('accountant', 'owner')) {
      const unmatched = await one(tx.select({ v: n }).from(bankLines).where(eq(bankLines.status, 'unmatched')));
      const [awaiting] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int` }).from(payments).where(eq(payments.status, 'awaiting'));
      const [lastClosed] = await tx.select({ p: periodLocks.period }).from(periodLocks).where(eq(periodLocks.status, 'closed')).orderBy(desc(periodLocks.period)).limit(1);
      const failed = await one(tx.select({ v: n }).from(outbox).where(eq(outbox.status, 'dead')));
      const [overdue] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.paidCents}), 0)::int` }).from(invoices)
        .where(and(inArray(invoices.status, ['open', 'part_paid']), sql`${invoices.dueOn} < ${DILI_TODAY}`));
      const held = await one(tx.select({ v: n }).from(companies).where(eq(companies.onHold, true)));
      const billsDue = await one(tx.select({ v: n }).from(supplierBills).where(and(eq(supplierBills.kind, 'bill'), inArray(supplierBills.status, ['open', 'part_paid']), sql`${supplierBills.dueDate} <= ${DILI_TODAY} + 7`)));
      const variances = await one(tx.select({ v: n }).from(supplierBills).where(and(eq(supplierBills.match, 'variance'), sql`${supplierBills.status} <> 'void'`)));
      const toApprove = can(s.actor, 'po.approve') ? await one(tx.select({ v: n }).from(purchaseOrders).where(eq(purchaseOrders.status, 'submitted'))) : 0;
      out.push({
        label: 'Finance',
        stats: [
          { label: 'Bank lines unmatched', value: String(unmatched), href: '/admin/finance/bank', bad: unmatched > 0 },
          { label: 'Transfers waiting', value: money(awaiting.sum), note: `${awaiting.count} payments`, href: '/admin/finance/bank' },
          { label: 'Overdue invoices', value: money(overdue.sum), note: `${overdue.count} invoice${overdue.count === 1 ? '' : 's'}${held ? ` · ${held} account${held === 1 ? '' : 's'} on hold` : ''}`, href: '/admin/accounts', bad: overdue.count > 0 },
          { label: 'Supplier bills due in 7 days', value: String(billsDue), note: variances ? `${variances} don’t match their order` : undefined, href: '/admin/purchasing/bills', bad: variances > 0 },
          ...(toApprove ? [{ label: 'Purchase orders to approve', value: String(toApprove), href: '/admin/purchasing/orders?status=submitted', bad: true }] : []),
          { label: 'Last month closed', value: lastClosed?.p ?? 'None yet', href: '/admin/finance/periods' },
          { label: 'Messages and exports that failed', value: String(failed), note: 'After every retry', bad: failed > 0 },
        ],
      });
    }

    if (has('owner')) {
      out.push({
        label: 'System',
        stats: [
          { label: 'Active staff', value: String(await one(tx.select({ v: n }).from(staff).where(eq(staff.status, 'active')))), href: can(s.actor, 'staff.manage') ? '/admin/staff' : undefined },
          { label: 'Signed in now', value: String(await one(tx.select({ v: n }).from(staffSessions).where(and(isNull(staffSessions.revokedAt), eq(staffSessions.twoFactorPassed, true), gt(staffSessions.lastSeenAt, sql`now() - interval '12 hours'`))))) },
          { label: 'Registered devices', value: String(await one(tx.select({ v: n }).from(devices).where(eq(devices.status, 'active')))), href: '/admin/devices' },
          { label: 'Messages waiting to send', value: String(await one(tx.select({ v: n }).from(outbox).where(sql`${outbox.status} in ('pending','processing')`))), note: 'Email, WhatsApp and push' },
        ],
      });
    }
    return out;
  }, s.actor.organisationId);

  const recent = can(s.actor, 'audit.view')
    ? await withOrg((tx) => tx.select({ e: auditEvents, actor: staff.name }).from(auditEvents).leftJoin(staff, eq(staff.id, auditEvents.actorStaffId)).orderBy(desc(auditEvents.id)).limit(8), s.actor.organisationId)
    : [];

  return (
    <>
      <div className="adm-welcome">
        <h1>{t('dash.welcome')}, {s.staff.name.split(' ')[0]}</h1>
        <p>{t('dash.subtitle')}</p>
      </div>
      {sections.map((sec) => (
        <section key={sec.label} className="adm-section">
          <h2 className="adm-section-label">{sec.label}</h2>
          <div className="adm-stats">
            {sec.stats.map((st) => {
              const body = <><span>{st.label}</span><b>{st.value}</b>{st.note && <small>{st.note}</small>}</>;
              const cls = `adm-stat-card${st.bad ? ' bad' : ''}`;
              return st.href ? <a key={st.label} href={st.href} className={cls}>{body}</a> : <div key={st.label} className={cls}>{body}</div>;
            })}
          </div>
        </section>
      ))}
      {!sections.length && <p className="adm-muted">Your role’s work appears here as its modules arrive.</p>}
      {recent.length > 0 && (
        <section className="adm-section">
          <div className="adm-between" style={{ marginBottom: 14 }}>
            <h2 className="adm-section-label" style={{ margin: 0 }}>{t('dash.activity')}</h2>
            <a href="/admin/audit" className="adm-muted">Full audit log →</a>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>When</th><th>Action</th><th>By</th><th>Entity</th></tr></thead>
              <tbody>
                {recent.map(({ e, actor }) => (
                  <tr key={e.id}><td>{fmtDate(e.createdAt)}</td><td><code>{e.action}</code></td><td>{actor ?? '—'}</td><td>{e.entityType} {e.entityId}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
