import type { Metadata } from 'next';
import { money as fmtMoney } from '@/lib/format';
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { decidable, poApprovalLimit, TYPES } from '@/modules/approvals/service';
import { staff } from '@/modules/identity/schema';
import { stockCounts } from '@/modules/inventory/schema';
import { purchaseOrders, suppliers } from '@/modules/purchasing/schema';
import { fmtDate } from '../data';
import { withParams } from '../Pager';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../EmptyRows';
import { headline, shownStatus, summaries } from './describe';
import { statusLabel } from '../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Approvals') };
}
const PILL: Record<string, string> = { pending: 'warn', approved: 'ok', approved_with_changes: 'ok', completed: 'ok', rejected: 'bad', expired: '', cancelled: '' };
const money = (c: number | null) => (c == null ? '' : fmtMoney(c / 100));

// Everyone sees their own requests; Managers and the Owner see everyone's.
export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const s = await requireStaff();
  const approver = s.actor.roles.some((r) => r.role === 'owner' || r.role === 'manager');
  // Requests waiting on this person (for permissions they hold outright), and their own
  const show = (await searchParams).show ?? 'pending';
  const statuses = show === 'pending' ? ['pending'] : show === 'open' ? ['approved', 'approved_with_changes'] : null;
  // "Approved, not used yet" leaves out approvals past their 30 minutes, even before the worker marks them (R2-L10)
  const { rows, what } = await withOrg(async (tx) => {
    const rows = await tx.select({ r: approvalRequests, by: staff.name }).from(approvalRequests).leftJoin(staff, eq(staff.id, approvalRequests.requestedBy))
      .where(and(statuses ? inArray(approvalRequests.status, statuses) : sql`true`, show === 'open' ? or(isNull(approvalRequests.expiresAt), gt(approvalRequests.expiresAt, new Date())) : undefined, or(decidable(s.actor), eq(approvalRequests.requestedBy, s.staff.id))))
      .orderBy(desc(approvalRequests.id)).limit(100);
    return { rows, what: await summaries(tx, rows.map((x) => x.r)) };
  }, s.actor.organisationId);
  // Stock counts and purchase orders are approved on their own pages; list the ones waiting here too, so
  // everything waiting on this person is in one place.
  const [counts, pos] = await withOrg(async (tx) => { const limit = await poApprovalLimit(tx, s.actor); return Promise.all([
    can(s.actor, 'stock.count.approve')
      ? tx.select({ id: stockCounts.id, number: stockCounts.number, by: staff.name, at: stockCounts.submittedAt }).from(stockCounts).leftJoin(staff, eq(staff.id, stockCounts.submittedBy))
        .where(and(eq(stockCounts.status, 'submitted'), ne(stockCounts.submittedBy, s.staff.id))).orderBy(stockCounts.submittedAt)
      : [],
    limit != null
      ? tx.select({ id: purchaseOrders.id, number: purchaseOrders.number, supplier: suppliers.name, usd: purchaseOrders.estUsdCents, at: purchaseOrders.submittedAt }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
        .where(and(eq(purchaseOrders.status, 'submitted'), ne(purchaseOrders.createdBy, s.staff.id), lte(sql`coalesce(${purchaseOrders.estUsdCents}, 0)`, limit))).orderBy(purchaseOrders.submittedAt)
      : [],
  ]); }, s.actor.organisationId);
  const tr = await staffTr();
  return (
    <>
      <h1>{tr('Approvals')}</h1>
      <p className="adm-muted">{approver ? tr('Requests from the till and the back office. Nobody approves their own request; an approval is single-use and expires 30 minutes after the decision.') : tr('Your requests.')}</p>
      <div className="adm-row" style={{ marginBottom: 16 }}>
        {[['pending', tr('Waiting')], ['open', tr('Approved, not used yet')], ['all', tr('All')]].map(([k, label]) => (
          <a key={k} className={`adm-btn small ${show === k ? '' : 'ghost'}`} href={withParams('/staff/approvals', { show: k })}>{label}</a>
        ))}
      </div>
      {/* At 390 px Asked by, Reason, When and Status fold under the number so Amount and Status stay on screen (QA loop 2026-12-03, L1 T-22) */}
      <div className="adm-table-wrap adm-appr">
        <table className="adm-table">
          <thead><tr><th>{tr('Number')}</th><th>{tr('What')}</th><th className="adm-wide-col">{tr('Asked by')}</th><th className="adm-wide-col">{tr('Reason')}</th><th className="adm-num">{tr('Amount')}</th><th className="adm-wide-col">{tr('When')}</th><th className="adm-wide-col">{tr('Status')}</th></tr></thead>
          <tbody>
            {rows.map(({ r, by }) => (
              <tr key={r.id}>
                <td><a href={`/staff/approvals/${r.id}`}>{r.number}</a><div className="adm-sub adm-narrow-only">{by} · {tr.msg(r.reason)} · {fmtDate(r.createdAt, tr.lang)}</div><div className="adm-narrow-only"><span className={`adm-pill ${PILL[shownStatus(r)] ?? ''}`}>{statusLabel(tr, shownStatus(r))}</span></div></td>
                <td>{headline(r).kind === 'free_text' ? tr('Quote free-text items') /* not "Discount" (QA loop 2026-12-03, L1 O-12) */ : tr.msg(TYPES[r.type as keyof typeof TYPES]?.label ?? r.type)}{(() => { const w = what.get(r.id); return w && (w.text || w.quantity != null || w.rows != null) ? <div className="adm-sub">{[w.text, w.quantity != null && tr('quantity {n}', { n: w.quantity }), w.rows != null && tr('{n} rows', { n: w.rows.toLocaleString('en-AU') })].filter(Boolean).join(' · ')}</div> : null; })()}</td>
                <td className="adm-wide-col">{by}</td>
                <td className="adm-wrap adm-wide-col">{tr.msg(r.reason)}{r.note && <div className="adm-sub">{r.note}</div>}</td>
                <td className="adm-num">{(() => { const h = headline(r); return h.kind === 'free_text' ? <>{money(h.cents)}<div className="adm-sub">{tr('free-text items')}</div></> : h.kind === 'rows' ? '' : money(r.amountCents); })()}</td>
                <td className="adm-wide-col">{fmtDate(r.createdAt, tr.lang)}</td>
                <td className="adm-wide-col"><span className={`adm-pill ${PILL[shownStatus(r)] ?? ''}`}>{statusLabel(tr, shownStatus(r))}</span></td>
              </tr>
            ))}
            {!rows.length && <EmptyRows cols={7}>{tr('Nothing here.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
      {counts.length + pos.length > 0 && (
        <section className="adm-section" style={{ marginTop: 32 }}>
          <h2 className="adm-section-label">{tr('Also waiting for you')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Number')}</th><th>{tr('What')}</th><th>{tr('From')}</th><th className="adm-num">{tr('Amount')}</th><th>{tr('Submitted on')}</th></tr></thead>
              <tbody>
                {counts.map((c) => <tr key={`c${c.id}`}><td><a href={`/staff/inventory/counts/${c.id}`}>{c.number}</a></td><td>{tr('Stock count')}</td><td>{c.by}</td><td /><td>{c.at ? fmtDate(c.at, tr.lang) : ''}</td></tr>)}
                {pos.map((p) => <tr key={`p${p.id}`}><td><a href={`/staff/purchasing/orders/${p.id}`}>{p.number}</a></td><td>{tr('Purchase order')}</td><td>{p.supplier}</td><td className="adm-num">{money(p.usd)}</td><td>{p.at ? fmtDate(p.at, tr.lang) : ''}</td></tr>)}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
