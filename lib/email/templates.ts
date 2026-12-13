// The emails the outbox sends (topic email.send): one entry per template name used with enqueue(). Each
// returns a subject, plain-text lines and an optional button; layout() wraps them as HTML and text, so every
// email looks the same and reads well without HTML. Pure functions: links arrive absolute in `ctx`.
// English only.

export type EmailParams = Record<string, unknown>;
export type EmailCtx = { site: string; orderUrl?: string; owner?: boolean };
type Body = { subject: string; lines: string[]; button?: { label: string; url: string } };

const s = (v: unknown) => (v == null ? '' : String(v));
const money = (v: unknown) => `$${s(v)}`;
const url = (ctx: EmailCtx, path: unknown) => (s(path).startsWith('http') ? s(path) : `${ctx.site}${s(path)}`);
const orderButton = (ctx: EmailCtx) => (ctx.orderUrl ? { label: 'See your order', url: ctx.orderUrl } : undefined);
const note = (v: unknown) => (s(v) ? [`Note from us: ${s(v)}`] : []);
const METHODS: Record<string, string> = { bank_transfer: 'bank transfer', pay_at_pickup: 'pay when you collect', terms: 'on account' };
const REFUND_TO: Record<string, string> = { original: 'the way you paid', store_credit: 'store credit', exchange: 'an exchange' };

const TEMPLATES: Record<string, (p: EmailParams, ctx: EmailCtx) => Body> = {
  sign_in_code: (p) => ({
    subject: `Your Mr. Loriku sign-in code: ${s(p.code)}`,
    lines: [`Your sign-in code is ${s(p.code)}.`, 'It works for 10 minutes. If you didn’t ask for it, you can ignore this email.'],
  }),
  password_reset: (p, ctx) => ({
    subject: 'Reset your Mr. Loriku password',
    lines: [`Hello ${s(p.name)},`, 'Someone asked to reset the password for your business account. The link works for one hour.', 'If it wasn’t you, ignore this email and your password stays the same.'],
    button: { label: 'Choose a new password', url: url(ctx, p.link) },
  }),
  account_approved: (p, ctx) => ({
    subject: 'Your Mr. Loriku business account is ready',
    lines: [`Hello ${s(p.name)},`, `We’ve approved the account for ${s(p.company)}. Sign in with your email and password to see your prices and order.`, ...note(p.note)],
    button: { label: 'Sign in', url: `${ctx.site}/account/login` },
  }),
  account_declined: (p) => ({
    subject: 'Your Mr. Loriku account application',
    lines: [`Hello ${s(p.name)},`, `We couldn’t approve the business account for ${s(p.company)}.`, ...note(p.note), 'Reply to this email if you’d like to talk about it.'],
  }),
  order_received: (p, ctx) => ({
    subject: `We’ve got your order ${s(p.number)}`,
    lines: [
      `Thank you. Your order ${s(p.number)} comes to ${money(p.total)}${METHODS[s(p.method)] ? `, paid by ${METHODS[s(p.method)]}` : ''}.`,
      ...(s(p.method) === 'bank_transfer' ? [Number(p.deposit) > 0 ? `Please pay the deposit of ${money(p.deposit)} by bank transfer, with ${s(p.number)} as the reference.` : `Please pay by bank transfer, with ${s(p.number)} as the reference.`] : []),
      'We’ll email you when it’s ready.',
    ],
    button: orderButton(ctx),
  }),
  order_needs_approval: (p, ctx) => ({
    subject: `Order ${s(p.number)} is waiting for your approval`,
    lines: [`A buyer on your team placed order ${s(p.number)}. It’s over their limit, so it waits for a buyer admin to approve it.`],
    button: { label: 'Review the order', url: `${ctx.site}/account/orders` },
  }),
  order_approved: (p, ctx) => ({ subject: `Order ${s(p.number)} is approved`, lines: [`Your order ${s(p.number)} is approved and we’re preparing it.`, ...note(p.note)], button: orderButton(ctx) }),
  order_declined: (p, ctx) => ({ subject: `Order ${s(p.number)} wasn’t approved`, lines: [`Your order ${s(p.number)} wasn’t approved, so we won’t prepare it.`, ...note(p.note)], button: orderButton(ctx) }),
  order_cancelled: (p, ctx) => ({ subject: `Order ${s(p.number)} is cancelled`, lines: [`Your order ${s(p.number)} is cancelled. If you’ve already paid, we’ll be in touch about the refund.`], button: orderButton(ctx) }),
  backorder_arrived: (p, ctx) => ({ subject: `Everything for ${s(p.number)} has arrived`, lines: [`The items you were waiting for on order ${s(p.number)} have arrived. We’re preparing it now.`], button: orderButton(ctx) }),
  payment_received: (p, ctx) => ({ subject: `Payment received for ${s(p.number)}`, lines: [`We’ve received ${money(p.amount)} for order ${s(p.number)}. Thank you.`], button: orderButton(ctx) }),
  order_ready: (p, ctx) => ({
    subject: `Order ${s(p.number)} is ready to collect`,
    lines: [
      `Your order ${s(p.number)} is ready at the shop.`,
      `Your pickup code is ${s(p.code)}. Show it when you collect.`,
      ...(Number(p.due) > 0 ? [`Still to pay: ${money(p.due)}.`] : []),
      `We keep it for ${s(p.days)} days.`,
    ],
    button: orderButton(ctx),
  }),
  docket_dispatched: (p, ctx) => ({ subject: `Order ${s(p.number)} is on its way`, lines: [`Your order ${s(p.number)} left the shop on delivery ${s(p.docket)}.`], button: orderButton(ctx) }),
  docket_delivered: (p, ctx) => ({ subject: `Order ${s(p.number)} was delivered`, lines: [`Delivery ${s(p.docket)} for order ${s(p.number)} was received by ${s(p.receivedBy)}.`], button: orderButton(ctx) }),
  invoice_issued: (p, ctx) => ({
    subject: `Invoice ${s(p.number)} for order ${s(p.order)}`,
    lines: [`Invoice ${s(p.number)} for order ${s(p.order)} comes to ${money(p.total)}${s(p.due) ? `, due by ${s(p.due)}` : ''}.`, 'You can see it with your orders in your account.'],
    button: { label: 'Open your account', url: `${ctx.site}/account/orders` },
  }),
  quote_sent: (p, ctx) => ({
    subject: `Your quote ${s(p.number)} from Mr. Loriku`,
    lines: [`Here is quote ${s(p.number)}${Number(p.version) > 1 ? ` (version ${s(p.version)})` : ''}${s(p.total) ? ` for ${money(p.total)}` : ''}.`, ...(s(p.validUntil) ? [`It’s valid until ${s(p.validUntil)}. Open it to accept it or tell us what to change.`] : [])],
    button: { label: 'Open the quote', url: url(ctx, p.link) },
  }),
  proof_ready: (p, ctx) => ({
    subject: `Your design proof for ${s(p.order)}`,
    lines: [`The design proof for order ${s(p.order)} (${s(p.job)}) is ready. Please check it and approve it, or tell us what to change. We start making it once you approve.`],
    button: { label: 'Check the proof', url: url(ctx, p.link) },
  }),
  return_accepted: (p, ctx) => ({ subject: `Return ${s(p.number)} is accepted`, lines: [`We’ve accepted return ${s(p.number)} for order ${s(p.order)}. Please bring the items to the shop.`, ...note(p.note)], button: orderButton(ctx) }),
  return_declined: (p, ctx) => ({ subject: `Return ${s(p.number)} wasn’t accepted`, lines: [`We couldn’t accept return ${s(p.number)} for order ${s(p.order)}.`, ...note(p.note)], button: orderButton(ctx) }),
  return_completed: (p) => ({ subject: `Return ${s(p.number)} is complete`, lines: [`Return ${s(p.number)} is complete. We’ve refunded ${money(p.refund)} to ${REFUND_TO[s(p.to)] ?? s(p.to)}.`] }),
  purchase_order: (p) => {
    const lines = (p.lines as { title: string; sku: string | null; quantity: number; unitCost: string }[] | undefined) ?? [];
    return {
      subject: `Purchase order ${s(p.number)} from Mr. Loriku`,
      lines: [
        `Please supply the following for purchase order ${s(p.number)}${s(p.currency) ? ` (prices in ${s(p.currency)})` : ''}:`,
        ...lines.map((l) => `${l.quantity} × ${l.title}${l.sku ? ` (${l.sku})` : ''} at ${l.unitCost}`),
        'Please quote this number on your invoice and delivery note. Reply to this email with any questions.',
      ],
    };
  },
  approval_waiting: (p, ctx) => ({
    subject: `${s(p.number)} has waited ${s(p.minutes)} minutes for approval`,
    lines: [`Approval request ${s(p.number)} has had no answer for ${s(p.minutes)} minutes.`],
    button: { label: 'Open Approvals', url: `${ctx.site}/admin/approvals` },
  }),
  // A quote request from the website, to the shop's address (29 Nov test, M1)
  quote_request: (p, ctx) => ({
    subject: `Quote request ${s(p.number)} from ${s(p.name) || 'the website'}`,
    lines: [
      `${s(p.name) || 'A customer'} asked for a quote on the website. It is saved as draft ${s(p.number)} for Sales to price and send.`,
      ...([['Email', p.email], ['Phone', p.phone], ['Organisation', p.organisation]] as const).filter(([, v]) => s(v)).map(([k, v]) => `${k}: ${s(v)}`),
      ...(s(p.request) ? [s(p.request)] : []),
    ],
    button: { label: 'Open the draft quote', url: url(ctx, p.link) },
  }),
  // A message from the website's contact form, to the shop's address (pre-production test 13 Dec 2026, finding 1)
  contact_message: (p) => ({
    subject: `Website message from ${s(p.name) || s(p.email) || 'a visitor'}`,
    lines: [
      `${s(p.name) || 'A visitor'} sent a message through the contact form. Reply to them at ${s(p.email) || 'the email below'}.`,
      ...([['Email', p.email], ['Phone', p.phone]] as const).filter(([, v]) => s(v)).map(([k, v]) => `${k}: ${s(v)}`),
      ...(s(p.extra) ? s(p.extra).split('\n') : []),
      ...(s(p.message) ? [s(p.message)] : []),
    ],
  }),
  end_of_day: (p, ctx) => {
    const d = p.summary as { day: string; sales: { orders: number; total: number }; cashDiscrepancy: number; voids: { n: number }; negativeStock: number } | undefined;
    const c = (n: number) => `$${(n / 100).toFixed(2)}`;
    return {
      subject: `End of day ${d?.day ?? ''}: ${c(d?.sales.total ?? 0)} from ${d?.sales.orders ?? 0} sales`,
      lines: d ? [
        `Sales: ${c(d.sales.total)} from ${d.sales.orders} ${d.sales.orders === 1 ? 'sale' : 'sales'}.`,
        `Cash: ${d.cashDiscrepancy === 0 ? 'balanced' : `${d.cashDiscrepancy < 0 ? 'short' : 'over'} ${c(Math.abs(d.cashDiscrepancy))}`}.`,
        `Voids: ${d.voids.n}. Items below zero: ${d.negativeStock}.`,
      ] : ['No summary was attached.'],
      button: { label: 'Open the day report', url: `${ctx.site}/admin/reports/day${d ? `?date=${d.day}` : ''}` },
    };
  },
};

export const EMAIL_TEMPLATES = Object.keys(TEMPLATES);

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function layout(b: Body, ctx: EmailCtx) {
  const footer = ctx.owner ? 'Sent by the Mr. Loriku back office.' : 'Mr. Loriku, Dili, Timor-Leste. Reply to this email if you have a question.';
  const text = [...b.lines, ...(b.button ? [`${b.button.label}: ${b.button.url}`] : []), '', footer].join('\n\n').replace(/\n\n\n\n/g, '\n\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(b.subject)}</title></head><body style="margin:0;background:#f4f4f4;font-family:Helvetica,Arial,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px">
<tr><td style="background:#111111;border-radius:8px 8px 0 0;padding:16px 24px;color:#ffffff;font-size:18px;font-weight:700">Mr. Loriku</td></tr>
<tr><td style="padding:24px;font-size:16px;line-height:1.5">
${b.lines.map((l) => `<p style="margin:0 0 16px">${esc(l)}</p>`).join('\n')}
${b.button ? `<p style="margin:24px 0 8px"><a href="${esc(b.button.url)}" style="display:inline-block;background:#ff4000;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:6px">${esc(b.button.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eeeeee;color:#6b6b6b;font-size:13px">${esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: b.subject, text, html };
}

/** Renders a template; throws on an unknown name so the outbox records the error instead of sending nothing. */
export function renderEmail(template: string, params: EmailParams, ctx: EmailCtx) {
  const t = TEMPLATES[template];
  if (!t) throw new Error(`Unknown email template "${template}"`);
  return layout(t(params, ctx), ctx);
}
