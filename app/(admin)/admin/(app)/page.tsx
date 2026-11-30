import { Fragment } from 'react';
import { AlertCircle, Boxes, CalendarDays, CircleCheck, Clock, Gavel, Landmark, Settings, type LucideIcon } from 'lucide-react';
import type { Metadata } from 'next';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { rowsOf, withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { isLang, translator } from '@/lib/i18n';
import { staffTr } from '@/lib/i18n/server';
import { auditEvents } from '@/lib/audit/schema';
import { outbox } from '@/lib/outbox/schema';
import { approvalRequests } from '@/modules/approvals/schema';
import { decidable, poApprovalLimit } from '@/modules/approvals/service';
import { bankLines, periodLocks } from '@/modules/finance/schema';
import { devices, staff, staffSessions } from '@/modules/identity/schema';
import { lotLevels, lots, stockCounts, stockLevels } from '@/modules/inventory/schema';
import { products } from '@/modules/catalogue/schema';
import { cashSessions, orders, payments } from '@/modules/sales/schema';
import { companies, invoices } from '@/modules/customers/schema';
import { purchaseOrders, supplierBills } from '@/modules/purchasing/schema';
import { toReceive } from '@/modules/purchasing/transfers';
import { companyDocuments, contractMilestones, shipments, tenders } from '@/modules/tenders/schema';
import { fmtDate, fmtDay } from './data';
import { SalesHero } from './SalesHero';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Home') };
}

// Role dashboards (spec section 12): each role's home shows its own work. Someone with several roles sees
// each role's section. Every card links to where the work is done.
// `alert` is how a red card reads in the Needs attention list, where it stands without its section's context
type Stat = { label: string; value: string; note?: string; href?: string; bad?: boolean; alert?: string; alertValue?: string };
const money = (c: number) => `$${(c / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = sql<number>`count(*)`.mapWith(Number);
// Asia/Dili is UTC+9 with no daylight saving; datetimes are stored in UTC. A fixed offset avoids needing MySQL's time zone tables.
const diliDate = (col: unknown) => sql`date(${col} + interval 9 hour)`;
const DILI_TODAY = diliDate(sql`utc_timestamp()`);
const isToday = (col: unknown) => sql`${diliDate(col)} = ${DILI_TODAY}`;
const SECTION_ICONS: Record<string, LucideIcon> = { Today: CalendarDays, 'My shift': Clock, Stock: Boxes, Finance: Landmark, Tenders: Gavel, System: Settings };
type TenderRow = { id: number; number: string; title: string; status: string; deadline: Date; docs: number; ready: number; missing: number; milestones: number; done: number; nextDue: string | null; overdue: number; shipping: number; late: number };

export default async function Dashboard() {
  const s = await requireStaff();
  const t = translator(isLang(s.staff.language) ? s.staff.language : 'tet');
  const tr = await staffTr();
  const TENDER_STATUS: Record<string, string> = { open: tr('Open'), preparing: tr('Preparing'), submitted: tr('Submitted'), won: tr('Won'), delivering: tr('Delivering') };
  const has = (...r: string[]) => s.actor.roles.some((x) => r.includes(x.role));
  const lead = has('owner', 'manager');
  const me = s.staff.id;

  const sections = await withOrg(async (tx) => {
    const out: { label: string; title: string; stats: Stat[] }[] = [];
    const one = async (q: Promise<{ v: number }[]>) => Number((await q)[0]?.v ?? 0);
    const realToday = and(eq(orders.training, false), sql`${orders.status} <> 'cancelled'`, isToday(orders.createdAt));

    if (lead) {
      const [today] = await tx.select({ count: n, total: sql<number>`coalesce(sum(${orders.totalCents}), 0)`.mapWith(Number), disc: sql<number>`coalesce(sum(${orders.discountCents}), 0)`.mapWith(Number) }).from(orders).where(realToday);
      const pending = await one(tx.select({ v: n }).from(approvalRequests).where(and(eq(approvalRequests.status, 'pending'), decidable(s.actor))));
      const [disc] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${cashSessions.discrepancyCents}), 0)`.mapWith(Number) }).from(cashSessions)
        .where(and(eq(cashSessions.training, false), sql`${cashSessions.discrepancyCents} <> 0`, gt(cashSessions.closedAt, sql`utc_timestamp() - interval 7 day`)));
      const stale = await one(tx.select({ v: n }).from(cashSessions).where(and(eq(cashSessions.status, 'open'), eq(cashSessions.training, false), sql`${diliDate(cashSessions.openedAt)} < ${DILI_TODAY}`)));
      const flagged = await one(tx.select({ v: n }).from(orders).where(and(sql`json_length(${orders.flags}) > 0`, gt(orders.createdAt, sql`utc_timestamp() - interval 7 day`))));
      out.push({
        label: 'Today',
        title: tr('Today'),
        stats: [
          { label: tr('Discounts today'), value: money(today.disc), href: '/admin/reports' },
          { label: tr('Waiting for approval'), value: String(pending), note: pending ? tr('Requests from the till') : tr('Nothing waiting'), href: '/admin/approvals', bad: pending > 0 },
          { label: tr('Cash differences, 7 days'), value: disc.count ? money(disc.sum) : tr('None'), note: disc.count ? (disc.count === 1 ? tr('{n} session', { n: disc.count }) : tr('{n} sessions', { n: disc.count })) : undefined, href: '/admin/cash-sessions', bad: disc.count > 0 },
          ...(stale ? [{ label: tr('Cash sessions left open'), value: String(stale), note: tr('Opened before today: count and close them'), href: '/admin/cash-sessions', bad: true }] : []),
          { label: tr('Sales flagged, 7 days'), value: String(flagged), note: tr('Oversold, offline stock conflicts, posted after close'), href: '/admin/orders', bad: flagged > 0 },
        ],
      });
    }

    if (has('cashier', 'sales_staff') && !lead) {
      const [mine] = await tx.select({ count: n, total: sql<number>`coalesce(sum(${orders.totalCents}), 0)`.mapWith(Number) }).from(orders).where(and(realToday, eq(orders.staffId, me)));
      const waiting = await one(tx.select({ v: n }).from(approvalRequests).where(and(eq(approvalRequests.requestedBy, me), eq(approvalRequests.status, 'pending'))));
      const ready = await one(tx.select({ v: n }).from(approvalRequests).where(and(eq(approvalRequests.requestedBy, me), inArray(approvalRequests.status, ['approved', 'approved_with_changes']))));
      const session = has('cashier') ? (await tx.select({ number: cashSessions.number, old: sql<boolean>`${diliDate(cashSessions.openedAt)} < ${DILI_TODAY}`.mapWith(Boolean) }).from(cashSessions).where(and(eq(cashSessions.openedBy, me), eq(cashSessions.status, 'open'), eq(cashSessions.training, false))).limit(1))[0] : undefined;
      out.push({
        label: 'My shift',
        title: tr('My shift'),
        stats: [
          { label: tr('My sales today'), value: money(mine.total), note: mine.count === 1 ? tr('{n} sale', { n: mine.count }) : tr('{n} sales', { n: mine.count }), href: '/admin/orders' },
          { label: tr('My requests waiting'), value: String(waiting), href: '/admin/approvals' },
          { label: tr('Approved, ready to use'), value: String(ready), note: ready ? tr('Finish them at the till') : undefined, href: '/admin/approvals?show=open' },
          ...(has('cashier') ? [{ label: tr('Cash session'), value: session ? tr('Open') : tr('Closed'), note: session?.old ? tr('{number}, opened before today: close it', { number: session.number }) : session?.number, href: '/till', bad: !!session?.old }] : []),
        ],
      });
    }

    if (has('logistics', 'manager', 'owner')) {
      // An approver doesn't count their own count: nobody approves their own (29 Nov test, round-1 low)
      const counts = await one(tx.select({ v: n }).from(stockCounts).where(and(eq(stockCounts.status, 'submitted'), lead ? sql`coalesce(${stockCounts.submittedBy}, 0) <> ${s.staff.id}` : undefined)));
      const negative = await one(tx.select({ v: n }).from(stockLevels).where(sql`${stockLevels.available} < 0`));
      const expiring = (days: number) => one(tx.select({ v: sql<number>`count(distinct ${lots.id})`.mapWith(Number) }).from(lots).innerJoin(lotLevels, eq(lotLevels.lotId, lots.id))
        .where(and(sql`${lots.expiresOn} <= ${DILI_TODAY} + interval ${days} day`, sql`${lotLevels.available} + ${lotLevels.onHold} > 0`)));
      const unplaced = await one(tx.select({ v: n }).from(products).where(and(isNull(products.categoryId), sql`${products.status} <> 'archived'`)));
      const due = await toReceive(tx);
      const late = due.po.filter((p) => p.expectedOn && p.expectedOn < new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date())).length;
      out.push({
        label: 'Stock',
        title: tr('Stock'),
        stats: [
          { label: tr('To receive'), value: String(due.po.length + due.tr.length), note: `${due.po.length === 1 ? tr('{n} purchase order', { n: due.po.length }) : tr('{n} purchase orders', { n: due.po.length })}, ${due.tr.length === 1 ? tr('{n} transfer', { n: due.tr.length }) : tr('{n} transfers', { n: due.tr.length })}${late ? ` · ${tr('{n} late', { n: late })}` : ''}`, href: '/admin/purchasing/orders?status=ordered', bad: late > 0 },
          { label: lead ? tr('Counts to approve') : tr('Counts waiting for approval'), value: String(counts), href: '/admin/inventory/counts', bad: counts > 0 && lead },
          { label: tr('Items below zero'), value: String(negative), note: tr('Sold more than recorded: count them'), href: '/admin/inventory?show=negative', bad: negative > 0 },
          { label: tr('Lots expiring in 30 days'), value: String(await expiring(30)), note: tr('{n} within 90 days', { n: await expiring(90) }), href: '/admin/reports?r=stock' },
          { label: tr('Products without a category'), value: unplaced.toLocaleString(), href: '/admin/products?category=none' },
        ],
      });
    }

    if (has('accountant', 'owner')) {
      const unmatched = await one(tx.select({ v: n }).from(bankLines).where(eq(bankLines.status, 'unmatched')));
      const [awaiting] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${payments.amountCents}), 0)`.mapWith(Number) }).from(payments).where(eq(payments.status, 'awaiting'));
      const [lastClosed] = await tx.select({ p: periodLocks.period }).from(periodLocks).where(eq(periodLocks.status, 'closed')).orderBy(desc(periodLocks.period)).limit(1);
      const failed = await one(tx.select({ v: n }).from(outbox).where(eq(outbox.status, 'dead')));
      const [overdue] = await tx.select({ count: n, sum: sql<number>`coalesce(sum(${invoices.totalCents} - ${invoices.paidCents}), 0)`.mapWith(Number) }).from(invoices)
        .where(and(inArray(invoices.status, ['open', 'part_paid']), sql`${invoices.dueOn} < ${DILI_TODAY}`));
      const held = await one(tx.select({ v: n }).from(companies).where(eq(companies.onHold, true)));
      const billsDue = await one(tx.select({ v: n }).from(supplierBills).where(and(eq(supplierBills.kind, 'bill'), inArray(supplierBills.status, ['open', 'part_paid']), sql`${supplierBills.dueDate} <= ${DILI_TODAY} + interval 7 day`)));
      const variances = await one(tx.select({ v: n }).from(supplierBills).where(and(eq(supplierBills.match, 'variance'), sql`${supplierBills.status} <> 'void'`)));
      const poLimit = await poApprovalLimit(tx, s.actor);
      const toApprove = poLimit != null ? await one(tx.select({ v: n }).from(purchaseOrders).where(and(eq(purchaseOrders.status, 'submitted'), sql`${purchaseOrders.createdBy} <> ${s.staff.id}`, sql`coalesce(${purchaseOrders.estUsdCents}, 0) <= ${poLimit}`))) : 0;
      out.push({
        label: 'Finance',
        title: tr('Finance'),
        stats: [
          { label: tr('Bank lines unmatched'), value: String(unmatched), href: '/admin/finance/bank', bad: unmatched > 0 },
          { label: tr('Transfers waiting'), value: money(awaiting.sum), note: awaiting.count === 1 ? tr('{n} payment', { n: awaiting.count }) : tr('{n} payments', { n: awaiting.count }), href: '/admin/finance/bank' },
          { label: tr('Overdue invoices'), value: money(overdue.sum), note: `${overdue.count === 1 ? tr('{n} invoice', { n: overdue.count }) : tr('{n} invoices', { n: overdue.count })}${held ? ` · ${held === 1 ? tr('{n} account on hold', { n: held }) : tr('{n} accounts on hold', { n: held })}` : ''}`, href: '/admin/accounts', bad: overdue.count > 0 },
          { label: tr('Supplier bills due in 7 days'), value: String(billsDue), note: variances ? tr('{n} don’t match their order', { n: variances }) : undefined, href: '/admin/purchasing/bills', bad: variances > 0 },
          ...(toApprove ? [{ label: tr('Purchase orders to approve'), value: String(toApprove), href: '/admin/purchasing/orders?status=submitted', bad: true }] : []),
          { label: tr('Last month closed'), value: lastClosed?.p ? fmtDay(lastClosed.p + '-01', tr.lang).replace(/^1\u00a0/, '') : tr('None yet'), href: '/admin/finance/periods' } /* a month, not 1998-08 (29 Nov test, R2-L6) */,
          { label: tr('Messages and exports that failed'), value: String(failed), note: tr('After every retry'), href: can(s.actor, 'settings.manage') ? '/admin/outbox?status=dead' : undefined, bad: failed > 0 },
        ],
      });
    }

    if (can(s.actor, 'tender.manage')) {
      const live = await one(tx.select({ v: n }).from(tenders).where(inArray(tenders.status, ['open', 'preparing'])));
      const soon = await one(tx.select({ v: n }).from(tenders).where(and(inArray(tenders.status, ['open', 'preparing']), sql`${tenders.deadline} <= utc_timestamp() + interval 7 day`)));
      const awaiting = await one(tx.select({ v: n }).from(tenders).where(eq(tenders.status, 'submitted')));
      const [contracts] = await tx.select({ count: n, value: sql<number>`coalesce(sum(${tenders.valueCents}), 0)`.mapWith(Number) }).from(tenders).where(inArray(tenders.status, ['won', 'delivering']));
      const overdue = await one(tx.select({ v: n }).from(contractMilestones).innerJoin(tenders, eq(tenders.id, contractMilestones.tenderId)).where(and(isNull(contractMilestones.doneOn), sql`${contractMilestones.dueOn} < ${DILI_TODAY}`, inArray(tenders.status, ['won', 'delivering']))));
      const lateShips = await one(tx.select({ v: n }).from(shipments).where(and(sql`${shipments.status} not in ('received', 'delivered_to_client')`, sql`${shipments.eta} < ${DILI_TODAY}`)));
      const expiring = await one(tx.select({ v: n }).from(companyDocuments).where(sql`${companyDocuments.expiresOn} <= ${DILI_TODAY} + interval 30 day`));
      out.push({
        label: 'Tenders',
        title: tr('Tenders'),
        stats: [
          { label: tr('Being prepared'), value: String(live), note: soon ? tr('{n} due within 7 days', { n: soon }) : tr('None due this week'), href: '/admin/tenders', bad: soon > 0, alert: soon === 1 ? tr('Tender due within 7 days') : tr('Tenders due within 7 days'), alertValue: String(soon) },
          { label: tr('Waiting for a result'), value: String(awaiting), href: '/admin/tenders?status=submitted' },
          { label: tr('Contracts running'), value: String(contracts.count), note: contracts.count ? tr('{amount} in all', { amount: money(Number(contracts.value)) }) : undefined, href: '/admin/tenders?status=won' },
          { label: tr('Milestones overdue'), value: String(overdue), href: '/admin/tenders', bad: overdue > 0 },
          { label: tr('Shipments late'), value: String(lateShips), href: '/admin/shipments', bad: lateShips > 0 },
          { label: tr('Library documents expiring in 30 days'), value: String(expiring), href: '/admin/tenders/library', bad: expiring > 0 },
        ],
      });
    }

    if (has('owner')) {
      out.push({
        label: 'System',
        title: tr('System'),
        stats: [
          { label: tr('Active staff'), value: String(await one(tx.select({ v: n }).from(staff).where(eq(staff.status, 'active')))), href: can(s.actor, 'staff.manage') ? '/admin/staff' : undefined },
          { label: tr('Signed in now'), value: String(await one(tx.select({ v: n }).from(staffSessions).where(and(isNull(staffSessions.revokedAt), eq(staffSessions.twoFactorPassed, true), gt(staffSessions.lastSeenAt, sql`utc_timestamp() - interval 12 hour`))))) },
          { label: tr('Registered devices'), value: String(await one(tx.select({ v: n }).from(devices).where(eq(devices.status, 'active')))), href: '/admin/devices' },
          { label: tr('Messages waiting to send'), value: String(await one(tx.select({ v: n }).from(outbox).where(sql`${outbox.status} in ('pending','processing')`))), note: tr('Email and push'), href: '/admin/outbox?status=pending' }, // (29 Nov test, M3)
        ],
      });
    }
    return out;
  }, s.actor.organisationId);

  // Sales today against the same day last week, and the last 14 days, for the Owner and Manager
  const trend = lead
    ? await withOrg(async (tx) => {
      const days = rowsOf<{ day: string; total: number; n: number }>(await tx.execute(sql`
        with recursive d as (select ${DILI_TODAY} - interval 13 day as day union all select day + interval 1 day from d where day < ${DILI_TODAY}),
        s as (select date(o.created_at + interval 9 hour) as day, sum(o.total_cents) as total, count(*) as n
              from orders o where o.training = false and o.status <> 'cancelled' and o.created_at > utc_timestamp() - interval 15 day group by 1)
        select cast(d.day as char) as day, coalesce(s.total, 0) as total, coalesce(s.n, 0) as n from d left join s on s.day = d.day order by 1`));
      const [weekAgo] = rowsOf<{ total: number }>(await tx.execute(sql`
        select coalesce(sum(o.total_cents), 0) as total from orders o
        where o.training = false and o.status <> 'cancelled' and date(o.created_at + interval 9 hour) = ${DILI_TODAY} - interval 7 day
          and time(o.created_at + interval 9 hour) <= time(utc_timestamp() + interval 9 hour)`));
      return { days: days.map((d) => ({ ...d, total: Number(d.total), n: Number(d.n) })), weekAgo: Number(weekAgo.total) };
    }, s.actor.organisationId)
    : null;
  const now = new Date();
  const part = (o: Intl.DateTimeFormatOptions) => now.toLocaleDateString('en-GB', { timeZone: 'Asia/Dili', ...o });
  // In Tetun: "Tersa, 3 Novembru"; the weekday and month names come from the dictionary
  const todayLabel = tr.lang === 'en' ? part({ weekday: 'long', day: 'numeric', month: 'long' }) : `${tr.msg(part({ weekday: 'long' }))}, ${part({ day: 'numeric' })} ${tr.msg(part({ month: 'long' }))}`;
  const attention = sections.flatMap((sec) => sec.stats.filter((st) => st.bad).map((st) => ({ ...st, section: sec.title })));

  // Progress of every live tender: documents while preparing, milestones and shipments once won
  const tenderRows: TenderRow[] = can(s.actor, 'tender.manage')
    ? await withOrg(async (tx) => {
      const rows = await tx.select({
        t: tenders,
        docs: sql<number>`(select count(*) from tender_documents d where d.tender_id = ${tenders.id} and d.required)`,
        ready: sql<number>`(select count(*) from tender_documents d where d.tender_id = ${tenders.id} and d.required and d.status in ('ready', 'submitted'))`,
        missing: sql<number>`(select count(*) from tender_documents d where d.tender_id = ${tenders.id} and d.required and d.status = 'missing')`,
        milestones: sql<number>`(select count(*) from contract_milestones m where m.tender_id = ${tenders.id})`,
        done: sql<number>`(select count(*) from contract_milestones m where m.tender_id = ${tenders.id} and m.done_on is not null)`,
        nextDue: sql<string | null>`(select cast(min(m.due_on) as char) from contract_milestones m where m.tender_id = ${tenders.id} and m.done_on is null)`,
        overdue: sql<number>`(select count(*) from contract_milestones m where m.tender_id = ${tenders.id} and m.done_on is null and m.due_on < ${DILI_TODAY})`,
        shipping: sql<number>`(select count(*) from shipments x where x.tender_id = ${tenders.id} and x.status not in ('received', 'delivered_to_client'))`,
        late: sql<number>`(select count(*) from shipments x where x.tender_id = ${tenders.id} and x.status not in ('received', 'delivered_to_client') and x.eta < ${DILI_TODAY})`,
      }).from(tenders).where(inArray(tenders.status, ['open', 'preparing', 'submitted', 'won', 'delivering'])).orderBy(tenders.deadline).limit(12);
      return rows.map(({ t, ...r }) => ({ id: t.id, number: t.number, title: t.title, status: t.status, deadline: t.deadline, ...r }));
    }, s.actor.organisationId)
    : [];
  const daysLeft = (d: Date) => Math.ceil((d.getTime() - Date.now()) / 86_400_000);

  const recent = can(s.actor, 'audit.view')
    ? await withOrg((tx) => tx.select({ e: auditEvents, actor: staff.name }).from(auditEvents).leftJoin(staff, eq(staff.id, auditEvents.actorStaffId)).orderBy(desc(auditEvents.id)).limit(8), s.actor.organisationId)
    : [];

  const tenderProgress = tenderRows.length > 0 && (
    <section className="adm-section">
      <div className="adm-between" style={{ marginBottom: 12 }}>
        <h2 className="adm-dash-head" style={{ margin: 0 }}><span className="adm-dash-icon"><Gavel size={16} aria-hidden /></span>{tr('Tender progress')}</h2>
        <a href="/admin/tenders" className="adm-muted">{tr('All tenders')}</a>
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Tender')}</th><th>{tr('Status')}</th><th>{tr('Deadline')}</th><th>{tr('Progress')}</th><th>{tr('Needs attention')}</th></tr></thead>
          <tbody>
            {tenderRows.map((r) => {
              const preparing = ['open', 'preparing'].includes(r.status);
              const total = preparing ? r.docs : r.milestones;
              const doneCount = preparing ? r.ready : r.done;
              const pct = total ? Math.round((doneCount / total) * 100) : 0;
              const left = daysLeft(r.deadline);
              const issues = [
                preparing && r.missing ? (r.missing === 1 ? tr('{n} document missing', { n: r.missing }) : tr('{n} documents missing', { n: r.missing })) : null,
                r.overdue ? (r.overdue === 1 ? tr('{n} milestone overdue', { n: r.overdue }) : tr('{n} milestones overdue', { n: r.overdue })) : null,
                r.late ? (r.late === 1 ? tr('{n} shipment late', { n: r.late }) : tr('{n} shipments late', { n: r.late })) : null,
              ].filter(Boolean);
              return (
                <tr key={r.id}>
                  <td><a href={`/admin/tenders/${r.id}`}>{r.number}</a><div className="adm-sub">{r.title}</div></td>
                  <td>{TENDER_STATUS[r.status] ?? r.status}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.deadline, tr.lang)}{preparing && <div className="adm-sub">{left < 0 ? tr('Passed') : left === 0 ? tr('Today') : left === 1 ? tr('{n} day left', { n: left }) : tr('{n} days left', { n: left })}</div>}</td>
                  <td style={{ minWidth: 180 }}>
                    {total ? (
                      <>
                        <div className="adm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={doneCount} aria-label={preparing ? tr('Documents ready') : tr('Milestones done')}><span style={{ width: `${pct}%` }} /></div>
                        <div className="adm-sub">{preparing ? tr('{done} of {total} documents ready', { done: doneCount, total }) : tr('{done} of {total} milestones done', { done: doneCount, total })}{!preparing && r.nextDue ? ` · ${tr('next {date}', { date: r.nextDue })}` : ''}{r.shipping ? ` · ${tr('{n} shipping', { n: r.shipping })}` : ''}</div>
                      </>
                    ) : <span className="adm-muted">{preparing ? tr('No documents listed') : r.status === 'submitted' ? tr('Waiting for the result') : tr('No milestones yet')}</span>}
                  </td>
                  <td>{issues.length ? issues.map((x) => <span key={x} className="adm-pill bad" style={{ marginRight: 4 }}>{x}</span>) : <span className="adm-muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <>
      <div className="adm-welcome">
        <div>
          <h1>{t('dash.welcome')}, {s.staff.name.split(' ')[0]}</h1>
          <p>{todayLabel} · {t('dash.subtitle')}</p>
        </div>
      </div>

      {(trend || sections.length > 0) && (
        <div className={`adm-dash-top${trend ? '' : ' single'}`}>
          {trend && <SalesHero days={trend.days} weekAgo={trend.weekAgo} tr={tr} />}
          <section className={`adm-attention${attention.length ? '' : ' clear'}`} aria-labelledby="attention-head">
            <h2 id="attention-head"><span className="adm-dash-icon">{attention.length ? <AlertCircle size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}</span>{attention.length ? tr('Needs attention ({n})', { n: attention.length }) : tr('All clear')}</h2>
            {attention.length ? (
              <ul>
                {attention.map((a) => (
                  <li key={`${a.section}-${a.label}`}>
                    {a.href ? <a href={a.href}><span>{a.alert ?? a.label}<small>{a.alert ? a.section : `${a.section}${a.note ? ` · ${a.note}` : ''}`}</small></span><b>{a.alertValue ?? a.value}</b></a> : <div><span>{a.alert ?? a.label}<small>{a.section}</small></span><b>{a.value}</b></div>}
                  </li>
                ))}
              </ul>
            ) : <p className="adm-muted">{tr('Nothing on this page needs you right now.')}</p>}
          </section>
        </div>
      )}

      {sections.map((sec) => {
        const Icon = SECTION_ICONS[sec.label] ?? CalendarDays;
        return (
        <Fragment key={sec.label}>
          <section className="adm-section">
            <h2 className="adm-dash-head"><span className="adm-dash-icon"><Icon size={16} aria-hidden /></span>{sec.title}</h2>
            <div className="adm-stats">
              {sec.stats.map((st) => {
                const body = <><span>{st.bad && <i className="adm-dot" aria-label={tr('Needs attention')} />}{st.label}</span><b>{st.value}</b>{st.note && <small>{st.note}</small>}</>;
                const cls = `adm-stat-card${st.bad ? ' bad' : ''}`;
                return st.href ? <a key={st.label} href={st.href} className={cls}>{body}</a> : <div key={st.label} className={cls}>{body}</div>;
              })}
            </div>
          </section>
          {sec.label === 'Tenders' && tenderProgress}
        </Fragment>
        );
      })}
      {!sections.length && <p className="adm-muted">{tr('Your role’s work appears here as its modules arrive.')}</p>}
      {recent.length > 0 && (
        <section className="adm-section">
          <div className="adm-between" style={{ marginBottom: 16 }}>
            <h2 className="adm-dash-head" style={{ margin: 0 }}><span className="adm-dash-icon"><Clock size={16} aria-hidden /></span>{t('dash.activity')}</h2>
            <a href="/admin/audit" className="adm-muted">{tr('Full audit log')}</a>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('When')}</th><th>{tr('Action')}</th><th>{tr('By')}</th><th>{tr('Entity')}</th></tr></thead>
              <tbody>
                {recent.map(({ e, actor }) => (
                  <tr key={e.id}><td>{fmtDate(e.createdAt, tr.lang)}</td><td><code>{e.action}</code></td><td>{actor ?? '—'}</td><td>{e.entityType} {e.entityId}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
