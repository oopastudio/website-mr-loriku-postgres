import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { staff } from '@/modules/identity/schema';
import { quoteLines, quotes } from '@/modules/orders/schema';
import { diliDay } from '@/modules/platform/fx';
import { orders } from '@/modules/sales/schema';
import { REASONS } from '@/modules/approvals/service';
import { concession, needsApproval, quoteApproval } from '@/modules/orders/quotes';
import { convertQuoteAction, requestQuoteApprovalAction, reviseQuoteAction, sendQuoteAction } from '../actions';
import { Editor, FindItems } from '../Editor';
import { findVariants, label, listCompanies, money, QUOTE_PILL, SERVICES } from '../data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay } from '../../data';
import { phone } from '@/lib/format';

export const metadata: Metadata = { title: 'Quote' };

export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; link?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ q: quotes, company: companies.name, companyPhone: companies.phone, companyEmail: companies.email, by: staff.name, order: orders.number }).from(quotes)
      .leftJoin(companies, eq(companies.id, quotes.companyId)).leftJoin(staff, eq(staff.id, quotes.createdBy)).leftJoin(orders, eq(orders.id, quotes.orderId)).where(eq(quotes.id, id));
    if (!row) return null;
    const given = await concession(tx, row.q);
    return {
      ...row,
      given,
      approval: row.q.status === 'draft' && needsApproval(s.actor, given) ? (await quoteApproval(tx, row.q, s.actor.staffId))?.status ?? 'none' : null,
      lines: await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, id)).orderBy(asc(quoteLines.position)),
      versions: await tx.select({ id: quotes.id, version: quotes.version, status: quotes.status, totalCents: quotes.totalCents, createdAt: quotes.createdAt, sentAt: quotes.sentAt }).from(quotes).where(eq(quotes.number, row.q.number)).orderBy(asc(quotes.version)),
    };
  }, orgId);
  if (!data) notFound();
  const { q, lines, versions } = data;
  const latest = versions[versions.length - 1];
  const isLatest = latest.id === q.id;
  const editable = isLatest && !['accepted', 'converted'].includes(q.status);
  const expired = q.validUntil < diliDay();
  const canSend = isLatest && ['draft', 'sent'].includes(q.status);
  const canConvert = ['sent', 'accepted'].includes(q.status) && !expired;
  const [companyList, found] = editable ? await Promise.all([listCompanies(orgId), findVariants(orgId, sp.find)]) : [[], []];
  let fullLink: string | null = null;
  if (sp.link?.startsWith('/quote/')) {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    fullLink = host ? `${h.get('x-forwarded-proto') ?? 'https'}://${host}${sp.link}` : sp.link;
  }
  const editor = editable && (
    <>
      <FindItems path={`/admin/quotes/${q.id}`} find={sp.find} />
      <Editor action={reviseQuoteAction} hidden={{ quoteId: q.id, status: q.status }} companies={companyList} lines={lines} found={found} find={sp.find} values={q}
        submit={q.status === 'draft' ? 'Save draft' : 'Save as a new version'} />
    </>
  );

  return (
    <>
      <p><a href="/admin/quotes">← Quotes</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{q.number} <span className="adm-muted">version {q.version}</span></h1>
          <div className="adm-sub">Created {fmtDate(q.createdAt)} by {data.by}{q.sentAt && ` · sent ${fmtDate(q.sentAt)}`}{q.decidedAt && ` · decided ${fmtDate(q.decidedAt)}`}</div>
        </div>
        <span className={`adm-pill ${QUOTE_PILL[q.status] ?? ''}`}>{label(q.status)}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {fullLink && (
        <div className="adm-msg info">
          Customer link (only shown now; sending again makes a new one):<br />
          <code style={{ wordBreak: 'break-all' }}>{fullLink}</code>
        </div>
      )}
      {!isLatest && <p className="adm-msg info">This is an older version. <a href={`/admin/quotes/${latest.id}`}>Open version {latest.version}</a> to change or send it.</p>}
      {q.status === 'sent' && expired && <p className="adm-msg info">This quote passed its date on {fmtDay(q.validUntil)}. Save a new version with a later date to send it again.</p>}
      {q.orderId && <p className="adm-msg ok">Converted to order <a href={`/admin/orders/${q.orderId}`}>{data.order}</a>.</p>}

      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Item</th><th className="adm-num">Qty</th><th className="adm-num">Price</th><th className="adm-num">Total</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.title}<div className="adm-sub">{[l.sku, l.service && (SERVICES[l.service as keyof typeof SERVICES] ?? l.service), !l.variantId && 'free text', l.note].filter(Boolean).join(' · ')}</div></td>
                  <td className="adm-num">{l.quantity}</td><td className="adm-num">{money(l.unitPriceCents)}</td><td className="adm-num">{money(l.quantity * l.unitPriceCents)}</td>
                </tr>
              ))}
              <tr><td colSpan={3}>Subtotal</td><td className="adm-num">{money(q.subtotalCents)}</td></tr>
              {q.discountCents > 0 && <tr><td colSpan={3}>Discount</td><td className="adm-num">{money(-q.discountCents)}</td></tr>}
              <tr><td colSpan={3}><b>Total</b></td><td className="adm-num"><b>{money(q.totalCents)}</b></td></tr>
              {q.depositDueCents > 0 && <tr><td colSpan={3}>Deposit due</td><td className="adm-num">{money(q.depositDueCents)}</td></tr>}
            </tbody>
          </table>
        </div>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>Customer</h2>
          <p>{data.company && <>{data.company}<br /></>}{q.customerName}{q.customerName && <br />}{phone(q.customerPhone ?? data.companyPhone)}{(q.customerPhone ?? data.companyPhone) && <br />}{q.customerEmail ?? data.companyEmail ?? <span className="adm-muted">No email: the link can’t be sent</span>}</p>
          <h2>Terms</h2>
          <p>{q.termsDays ? `${q.termsDays} days on account` : 'Pay on order'}<br />Valid until {fmtDay(q.validUntil)}</p>
          {q.note && <p className="adm-sub" style={{ whiteSpace: 'pre-line' }}>{q.note}</p>}
          {canSend && data.approval && !['approved', 'approved_with_changes'].includes(data.approval) && (
            data.approval === 'pending' ? <p className="adm-msg info">Waiting for a Manager to approve {money(data.given.total)} off the list price. You can send it once it is approved.</p> : (
              <form action={requestQuoteApprovalAction} className="adm-form">
                <input type="hidden" name="quoteId" value={q.id} />
                <p className="adm-sub" style={{ margin: 0 }}>{data.approval === 'none' ? '' : `The last request was ${label(data.approval)}. `}This quote gives {money(data.given.total)} off the list price{data.given.below > 0 && data.given.discount > 0 ? ' (discount and prices under list)' : data.given.below > 0 ? ' (prices under list)' : ''}, so a Manager approves it before it is sent.</p>
                <label>Reason<select name="reason" required defaultValue="">{[<option key="" value="" disabled>Choose…</option>, ...REASONS.discount.map((r) => <option key={r}>{r}</option>)]}</select></label>
                <label>Note<input name="note" /></label>
                <button className="adm-btn">Ask for approval</button>
              </form>
            )
          )}
          {canSend && (!data.approval || ['approved', 'approved_with_changes'].includes(data.approval)) && (
            <form action={sendQuoteAction}>
              <input type="hidden" name="quoteId" value={q.id} />
              <button className="adm-btn">{q.status === 'draft' ? 'Send to the customer' : 'Send again with a new link'}</button>
            </form>
          )}
          {versions.length > 1 && (
            <>
              <h2>Versions</h2>
              {versions.map((v) => (
                <p key={v.id} style={{ margin: '0 0 4px' }}>
                  {v.id === q.id ? <b>Version {v.version}</b> : <a href={`/admin/quotes/${v.id}`}>Version {v.version}</a>}
                  <span className="adm-sub"> · {label(v.status)} · {money(v.totalCents)} · {fmtDate(v.sentAt ?? v.createdAt)}</span>
                </p>
              ))}
            </>
          )}
        </aside>
      </div>

      {canConvert && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Turn into an order</h2>
          <p className="adm-sub">When the customer accepted by phone or in person. The order uses the quoted prices and sets the stock aside.</p>
          <form action={convertQuoteAction} className="adm-filters" style={{ marginBottom: 0 }}>
            <input type="hidden" name="quoteId" value={q.id} />
            <label>Fulfilment <select name="fulfilment" defaultValue="pickup"><option value="pickup">Pickup</option><option value="delivery">Delivery</option></select></label>
            <label className="grow">Delivery address <input name="deliveryAddress" placeholder="Needed for delivery" /></label>
            <label>Customer PO <input name="clientPo" /></label>
            <button className="adm-btn">Create order</button>
          </form>
        </section>
      )}

      {editor && (q.status === 'draft' ? (
        <section style={{ marginTop: 24 }}><h2>Edit draft</h2>{editor}</section>
      ) : (
        <details style={{ marginTop: 24 }} open={!!sp.find}>
          <summary><b>Change the quote</b> <span className="adm-sub">(saves version {q.version + 1} as a draft; this version stays as sent)</span></summary>
          <div style={{ marginTop: 12 }}>{editor}</div>
        </details>
      ))}
    </>
  );
}
