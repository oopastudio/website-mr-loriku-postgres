import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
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
import { concession, needsApproval, quoteApprovalState } from '@/modules/orders/quotes';
import { applyApprovedAmountAction, convertQuoteAction, requestQuoteApprovalAction, reviseQuoteAction, sendQuoteAction } from '../actions';
import { Editor, FindItems } from '../Editor';
import { findVariants, label, listCompanies, money, QUOTE_PILL, SERVICES } from '../data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay } from '../../data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Quote') }; }

export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; company?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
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
      approval: row.q.status === 'draft' && needsApproval(s.actor, given) ? await quoteApprovalState(tx, row.q, s.actor.staffId, given) : null,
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
  // An expired quote isn't sent again: the customer couldn't use the link (29 Nov round 2, R2-L3)
  const canSend = isLatest && ['draft', 'sent'].includes(q.status) && !expired;
  const canConvert = ['sent', 'accepted'].includes(q.status) && !expired;
  // The quote's own account stays in the list; found items at the account's prices (QA loop 2026-12-03, S2-1 and S2-18)
  const [companyList, found] = editable ? await Promise.all([listCompanies(orgId, q.companyId), findVariants(orgId, sp.find, Number(sp.company) || q.companyId)]) : [[], []];
  let fullLink: string | null = null;
  // Set by Send for five minutes, so the customer's token never sits in the address bar (29 Nov test, low)
  const sentLink = (await cookies()).get(`quote_link_${q.id}`)?.value;
  if (sentLink?.startsWith('/quote/')) {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    fullLink = host ? `${h.get('x-forwarded-proto') ?? 'https'}://${host}${sentLink}` : sentLink;
  }
  const editor = editable && (
    <>
      <FindItems path={`/staff/quotes/${q.id}`} find={sp.find} error={sp.error} />
      <Editor action={reviseQuoteAction} hidden={{ quoteId: q.id, status: q.status }} companies={companyList} lines={lines} found={found} find={sp.find} values={q}
        submit={q.status === 'draft' ? tr('Save draft') : tr('Save as a new version')} />
    </>
  );

  return (
    <>
      <p><a className="adm-back" href="/staff/quotes">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{q.number} <span className="adm-muted">{tr('version {n}', { n: q.version })}</span></h1>
          <div className="adm-sub">{tr('Created {when} by {name}', { when: fmtDate(q.createdAt, tr.lang), name: data.by ?? '' })}{q.sentAt && ` · ${tr('sent {when}', { when: fmtDate(q.sentAt, tr.lang) })}`}{q.decidedAt && ` · ${tr('decided {when}', { when: fmtDate(q.decidedAt, tr.lang) })}`}</div>
        </div>
        <div className="adm-row">
          <a className="adm-btn ghost small" href={`/staff/quotes/${q.id}/pdf`} target="_blank" rel="noopener">{tr('Quote PDF')}</a>
          <a className="adm-btn ghost small" href={`/staff/quotes/${q.id}/pdf?as=proforma`} target="_blank" rel="noopener">{tr('Pro forma invoice PDF')}</a>
          <span className={`adm-pill ${QUOTE_PILL[q.status] ?? ''}`}>{statusLabel(tr, q.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {fullLink && (
        <div className="adm-msg info">
          {tr('Customer link (only shown now; sending again makes a new one):')}<br />
          <code style={{ wordBreak: 'break-all' }}>{fullLink}</code>
        </div>
      )}
      {!isLatest && <p className="adm-msg info">{tr('This is an older version.')} <a href={`/staff/quotes/${latest.id}`}>{tr('Open version {n}', { n: latest.version })}</a> {tr('to change or send it.')}</p>}
      {['draft', 'sent'].includes(q.status) && isLatest && expired && <p className="adm-msg info">{tr('This quote passed its date on {date}. Save a new version with a later date to send it again.', { date: fmtDay(q.validUntil, tr.lang) })}</p>}
      {q.orderId && <p className="adm-msg ok">{tr('Converted to order')} <a href={`/staff/orders/${q.orderId}`}>{data.order}</a>.</p>}

      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th className="adm-num">{tr('Price')}</th><th className="adm-num">{tr('Total')}</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="adm-wrap">{l.title}<div className="adm-sub">{/* wraps, so the Total column stays on screen at 1280 (QA loop 2026-12-03, L1 O-13) */}{[l.sku, l.service && (SERVICES[l.service as keyof typeof SERVICES] ? tr.msg(SERVICES[l.service as keyof typeof SERVICES]) : l.service), !l.variantId && tr('free text'), l.note].filter(Boolean).join(' · ')}</div></td>
                  <td className="adm-num">{l.quantity}</td><td className="adm-num">{money(l.unitPriceCents)}</td><td className="adm-num">{money(l.quantity * l.unitPriceCents)}</td>
                </tr>
              ))}
              <tr><td colSpan={3}>{tr('Subtotal')}</td><td className="adm-num">{money(q.subtotalCents)}</td></tr>
              {q.discountCents > 0 && <tr><td colSpan={3}>{tr('Discount')}</td><td className="adm-num">{money(-q.discountCents)}</td></tr>}
              <tr><td colSpan={3}><b>{tr('Total')}</b></td><td className="adm-num"><b>{money(q.totalCents)}</b></td></tr>
              {q.depositDueCents > 0 && <tr><td colSpan={3}>{tr('Deposit due')}</td><td className="adm-num">{money(q.depositDueCents)}</td></tr>}
            </tbody>
          </table>
        </div>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Customer')}</h2>
          <p>{data.company && <>{data.company}<br /></>}{q.customerName}{q.customerName && <br />}{phone(q.customerPhone ?? data.companyPhone)}{(q.customerPhone ?? data.companyPhone) && <br />}{q.customerEmail ?? data.companyEmail ?? <span className="adm-muted">{tr('No email: the link can’t be sent')}</span>}</p>
          <h2>{tr('Terms')}</h2>
          <p>{q.termsDays ? tr('{n} days on account', { n: q.termsDays }) : tr('Pay on order')}<br />{tr('Valid until {date}', { date: fmtDay(q.validUntil, tr.lang) })}</p>
          {q.note && <p className="adm-sub" style={{ whiteSpace: 'pre-line' }}>{q.note}</p>}
          {canSend && data.approval && <ApprovalBox a={data.approval} id={q.id} tr={tr} />}
          {canSend && (!data.approval || data.approval.state === 'ready') && (
            <form action={sendQuoteAction}>
              <input type="hidden" name="quoteId" value={q.id} />
              <button className="adm-btn">{q.status === 'draft' ? tr('Send to the customer') : tr('Send again with a new link')}</button>
            </form>
          )}
          {versions.length > 1 && (
            <>
              <h2>{tr('Versions')}</h2>
              {versions.map((v) => (
                <p key={v.id} style={{ margin: '0 0 4px' }}>
                  {v.id === q.id ? <b>{tr('Version {n}', { n: v.version })}</b> : <a href={`/staff/quotes/${v.id}`}>{tr('Version {n}', { n: v.version })}</a>}
                  <span className="adm-sub"> · {statusLabel(tr, v.status)} · {money(v.totalCents)} · {fmtDate(v.sentAt ?? v.createdAt, tr.lang)}</span>
                </p>
              ))}
            </>
          )}
        </aside>
      </div>

      {canConvert && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Turn into an order')}</h2>
          <p className="adm-sub">{tr('When the customer accepted by phone or in person. The order uses the quoted prices and sets the stock aside.')}</p>
          <form action={convertQuoteAction} className="adm-filters" style={{ marginBottom: 0 }}>
            <input type="hidden" name="quoteId" value={q.id} /><input type="hidden" name="key" value={randomUUID()} />{/* a double-click makes one order (QA loop 2026-12-03, L1 O-11) */}
            <label>{tr('Fulfilment')} <select name="fulfilment" defaultValue="pickup"><option value="pickup">{tr('Pickup')}</option><option value="delivery">{tr('Delivery')}</option></select></label>
            <label className="grow">{tr('Delivery address')} <input name="deliveryAddress" placeholder={tr('Needed for delivery')} /></label>
            <label>{tr('Customer PO')} <input name="clientPo" /></label>
            <button className="adm-btn">{tr('Create order')}</button>
          </form>
        </section>
      )}

      {editor && (q.status === 'draft' ? (
        <section style={{ marginTop: 24 }}><h2>{tr('Edit draft')}</h2>{editor}</section>
      ) : (
        <details style={{ marginTop: 24 }} open={!!sp.find}>
          <summary><b>{tr('Change the quote')}</b> <span className="adm-sub">{tr('(saves version {n} as a draft; this version stays as sent)', { n: q.version + 1 })}</span></summary>
          <div style={{ marginTop: 12 }}>{editor}</div>
        </details>
      ))}
    </>
  );
}

type Approval = NonNullable<Awaited<ReturnType<typeof quoteApprovalState>>>;

/** Where the Manager's approval for this draft stands, and what to do next (29 Nov test, M5 and R2-L1). Send
 *  is offered only when the approval covers the quote as it is now. */
function ApprovalBox({ a, id, tr }: { a: Approval; id: number; tr: Awaited<ReturnType<typeof staffTr>> }) {
  const g = a.given;
  const ref = a.request && <a href={`/staff/approvals/${a.request.id}`}>{a.request.number}</a>;
  if (a.state === 'pending') return <p className="adm-msg info">{g.total > 0 ? tr('Waiting for a Manager to approve {amount} off the list price. You can send it once it is approved.', { amount: money(g.total) }) : tr('Waiting for a Manager to approve the free-text items. You can send it once they are approved.')} {ref}</p>;
  if (a.state === 'ready') return <p className="adm-msg ok">{g.total > 0 ? tr('A Manager approved {amount} off the list price.', { amount: money(a.approvedCents ?? g.total) }) : tr('A Manager approved the free-text items.')} {ref}{a.request?.decisionNote && <><br />{a.request.decisionNote}</>}</p>;
  if (a.state === 'short') return (
    <form action={applyApprovedAmountAction} className="adm-form">
      <input type="hidden" name="quoteId" value={id} />
      <p className="adm-msg info" style={{ margin: 0 }}>{tr('A Manager approved {approved} off the list price, not the {asked} you asked for.', { approved: money(a.approvedCents ?? 0), asked: money(g.total) })} {ref}{a.request?.decisionNote && <><br />{a.request.decisionNote}</>}</p>
      <p className="adm-sub" style={{ margin: 0 }}>{tr('Apply it to lower the discount, then send. Or change the prices yourself; the same approval covers any version up to that amount.')}</p>
      <button className="adm-btn">{tr('Apply the approved amount')}</button>
    </form>
  );
  const last = a.state === 'changed' ? tr('The quote changed after it was approved, so it needs a new approval.')
    : a.state === 'expired' ? tr('The approval expired before the quote was sent.')
    : a.state === 'none' ? '' : tr('The last request was {status}.', { status: tr.msg(label(a.state)) });
  return (
    <form action={requestQuoteApprovalAction} className="adm-form">
      <input type="hidden" name="quoteId" value={id} />
      <input type="hidden" name="key" value={randomUUID()} />{/* a double-click asks once (QA loop 2026-12-03, SO3-2) */}
      <p className="adm-sub" style={{ margin: 0 }}>
        {last && <>{last} </>}
        {g.customLines > 0 && <>{tr('It has {n} free-text items worth {amount}.', { n: String(g.customLines), amount: money(g.custom) })} </>}
        {g.total > 0
          ? <>{tr('This quote gives {amount} off the list price', { amount: money(g.total) })}{g.below > 0 && g.discount > 0 ? ` ${tr('(discount and prices under list)')}` : g.below > 0 ? ` ${tr('(prices under list)')}` : ''}{tr(', so a Manager approves it before it is sent.')}</>
          : tr('A Manager approves free-text items before the quote is sent.')}
      </p>
      {/* Free-text items only: nothing is discounted, so no discount reason to pick (QA loop 2026-12-03, L1 O-12) */}
      {g.total > 0
        ? <label>{tr('Reason')}<select name="reason" required defaultValue="">{[<option key="" value="" disabled>{tr('Choose…')}</option>, ...REASONS.discount.filter((r) => r !== 'Free-text items to check').map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)]}</select></label>
        : <input type="hidden" name="reason" value="Free-text items to check" />}
      <label>{tr('Note')}<input name="note" /></label>
      <button className="adm-btn">{tr('Ask for approval')}</button>
    </form>
  );
}
