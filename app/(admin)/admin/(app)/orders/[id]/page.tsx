import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, eq, or, and } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { approvalRequests } from '@/modules/approvals/schema';
import { staff } from '@/modules/identity/schema';
import { cashSessions, orderLines, orders, payments, tills } from '@/modules/sales/schema';
import { fmtDate } from '../../data';

export const metadata: Metadata = { title: 'Sale' };
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
const TENDER: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', wallet: 'Mobile wallet', store_credit: 'Store credit' };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ o: orders, by: staff.name, till: tills.code, session: cashSessions.number }).from(orders).leftJoin(staff, eq(staff.id, orders.staffId))
      .leftJoin(tills, eq(tills.id, orders.tillId)).leftJoin(cashSessions, eq(cashSessions.id, orders.cashSessionId)).where(eq(orders.id, id));
    if (!row) return null;
    return {
      ...row,
      lines: await tx.select().from(orderLines).where(eq(orderLines.orderId, id)).orderBy(asc(orderLines.position)),
      pays: await tx.select().from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.id)),
      approvals: await tx.select().from(approvalRequests).where(or(and(eq(approvalRequests.refType, 'cart'), eq(approvalRequests.refId, row.o.clientId)), and(eq(approvalRequests.refType, 'order'), eq(approvalRequests.refId, row.o.clientId)))),
    };
  }, s.actor.organisationId);
  if (!data) notFound();
  const o = data.o;
  if (s.actor.roles.every((r) => r.role === 'cashier') && o.staffId !== s.staff.id) notFound();
  return (
    <>
      <p><a href="/admin/orders">← Sales</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{o.number}</h1>
          <div className="adm-sub">{fmtDate(o.createdAt)} · {data.till} · session {data.session} · {data.by}{o.offline && ' · made offline'}{o.training && ' · training'}</div>
        </div>
        <div className="adm-row">
          {o.flags.map((f) => <span key={f} className="adm-pill bad">{f.replace(/_/g, ' ')}</span>)}
          <span className={`adm-pill ${o.status === 'cancelled' ? 'bad' : 'ok'}`}>{o.status === 'cancelled' ? 'voided' : o.status}</span>
        </div>
      </div>
      {o.note && <p className="adm-msg info">{o.note}</p>}
      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Item</th><th className="adm-num">Qty</th><th className="adm-num">Price</th><th className="adm-num">Discount</th><th className="adm-num">Total</th></tr></thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.title}<div className="adm-sub">{l.sku}{l.custom && ' · custom item'}{l.listPriceCents != null && l.listPriceCents !== l.unitPriceCents && ` · list ${money(l.listPriceCents)}`}{l.lots?.length ? ` · lot ${l.lots.map((x) => x.lotId).join(', ')}` : ''}</div></td>
                  <td className="adm-num">{l.quantity}</td><td className="adm-num">{money(l.unitPriceCents)}</td><td className="adm-num">{l.discountCents ? money(-l.discountCents) : ''}</td><td className="adm-num">{money(l.totalCents)}</td>
                </tr>
              ))}
              <tr><td colSpan={4}>Subtotal</td><td className="adm-num">{money(o.subtotalCents)}</td></tr>
              {o.discountCents > 0 && <tr><td colSpan={4}>Discount</td><td className="adm-num">{money(-o.discountCents)}</td></tr>}
              {o.taxCents > 0 && <tr><td colSpan={4}>Tax</td><td className="adm-num">{money(o.taxCents)}</td></tr>}
              <tr><td colSpan={4}><b>Total</b></td><td className="adm-num"><b>{money(o.totalCents)}</b></td></tr>
            </tbody>
          </table>
        </div>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>Payments</h2>
          {data.pays.map((p) => <div key={p.id} className="adm-between" style={{ marginBottom: 6 }}><span>{TENDER[p.method] ?? p.method}{p.reference && <span className="adm-sub"> · {p.reference}</span>}{p.status !== 'captured' && <span className="adm-sub"> · {p.status}</span>}</span><b>{money(p.amountCents)}</b></div>)}
          {!data.pays.length && <p className="adm-muted">Not paid yet.</p>}
          <p><span className={`adm-pill ${o.paymentStatus === 'paid' ? 'ok' : 'warn'}`}>{o.paymentStatus.replace(/_/g, ' ')}</span></p>
          {(o.customerName || o.customerPhone) && <><h2>Customer</h2><p>{o.customerName}<br />{o.customerPhone}</p></>}
          {data.approvals.length > 0 && <><h2>Approvals</h2>{data.approvals.map((a) => <p key={a.id} style={{ margin: '0 0 4px' }}><a href={`/admin/approvals/${a.id}`}>{a.number}</a> <span className="adm-sub">{a.type} · {a.status.replace(/_/g, ' ')}{a.decidedOnTill && ' · on till'}</span></p>)}</>}
        </aside>
      </div>
    </>
  );
}
