// Accounting export (spec section 12, brief A7: CSV journal export; connectors later). One software-neutral
// set of journal lines in USD, mapped to the chart of accounts in Settings (chart_of_accounts):
//
//   till    daily per location: tenders and the unpaid balance against sales and tax; cash over or short. Orders on
//           account are left out: their invoices carry the sale. A void's refunds are tenders too.
//   return  customer returns: sales and tax back against what is owed (or store credit); goods back to inventory
//   cogs    monthly cost of goods sold at the cost recorded on each sale line
//   receipt goods received at landed cost (inventory against goods received not invoiced)
//   landed  landed cost adjustments (inventory and cost of goods against GRNI)
//   rts     goods returned to supplier at average cost
//   bill    supplier bills and credit notes at the costed rate, original currency alongside
//   supplier_payment  payments at the USD paid, with the exchange gain or loss
//   invoice / credit_note / customer_receipt  customer invoices, credit notes and money received on account
//
// Every entry balances (debits = credits), which the tests check.

import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import { settings } from '@/modules/platform/schema';

export type JournalLine = { date: string; journal: string; reference: string; account: string; code: string; debit: number; credit: number; currency: string; original: number | null; description: string };

const DEFAULT_ACCOUNTS: Record<string, string> = { sales: '4000', tax: '2200', cash: '1000', bank: '1010', wallet: '1020', store_credit: '2300', receivables: '1100', inventory: '1200', grni: '2050', payables: '2000', cogs: '5000', fx: '7900', cash_over_short: '6900' };
// An exchange is paid by the return it came from: the return credits receivables and the exchange takes it back
const TENDER_ACCOUNT: Record<string, string> = { cash: 'cash', bank_transfer: 'bank', wallet: 'wallet', store_credit: 'store_credit', exchange: 'receivables' };

/** The account code for each journal role (sales, cash, cogs…), from Settings over the defaults. */
export async function accounts(tx: Tx) {
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'chart_of_accounts'));
  const map = { ...DEFAULT_ACCOUNTS };
  for (const pair of (Array.isArray(r?.value) ? r.value : []) as string[]) {
    const [k, v] = String(pair).split('=').map((x) => x.trim());
    if (k && v) map[k] = v;
  }
  return map;
}

const q = async <T>(tx: Tx, query: ReturnType<typeof sql>) => (await tx.execute(query)) as unknown as T[];

export async function journal(tx: Tx, from: string, to: string): Promise<JournalLine[]> {
  const acc = await accounts(tx);
  const out: JournalLine[] = [];
  const add = (date: string, journal: string, reference: string, description: string, lines: [string, number, number?, string?, number?][]) => {
    for (const [account, debit, credit = 0, currency = 'USD', original] of lines) {
      if (!debit && !credit) continue;
      // A negative amount goes on the other side
      const d = debit - credit;
      out.push({ date, journal, reference, account, code: acc[account] ?? account, debit: d > 0 ? d : 0, credit: d < 0 ? -d : 0, currency, original: original ?? null, description });
    }
  };
  const range = sql`between ${from}::date and ${to}::date`;
  const onAccount = sql`(o.payment_method = 'terms' and o.company_id is not null)`;

  // Till: sales and payments per location and day
  const sales = await q<{ day: string; loc: string; net: number; tax: number }>(tx, sql`
    select (o.created_at at time zone 'Asia/Dili')::date::text as day, l.code as loc, sum(ol.unit_price_cents::bigint * ol.quantity - ol.discount_cents)::bigint as net, sum(ol.tax_cents)::bigint as tax
    from orders o join order_lines ol on ol.order_id = o.id join locations l on l.id = o.location_id
    where o.training = false and o.status <> 'cancelled' and not ${onAccount} and (o.created_at at time zone 'Asia/Dili')::date ${range} group by 1, 2`);
  const pays = await q<{ day: string; loc: string; method: string; amount: number }>(tx, sql`
    select (p.created_at at time zone 'Asia/Dili')::date::text as day, l.code as loc, p.method, sum(p.amount_cents)::bigint as amount
    from payments p join orders o on o.id = p.order_id join locations l on l.id = o.location_id
    where o.training = false and not ${onAccount} and (p.status = 'captured' or (p.status = 'refunded' and p.amount_cents < 0)) and (p.created_at at time zone 'Asia/Dili')::date ${range} group by 1, 2, 3`);
  const keys = new Set([...sales, ...pays].map((r) => `${r.day}|${r.loc}`));
  for (const k of [...keys].sort()) {
    const [day, loc] = k.split('|');
    const s = sales.find((r) => r.day === day && r.loc === loc);
    const net = Number(s?.net ?? 0), tax = Number(s?.tax ?? 0);
    const p = pays.filter((r) => r.day === day && r.loc === loc);
    const paid = p.reduce((n, r) => n + Number(r.amount), 0);
    add(day, 'till', `TILL-${loc}-${day}`, `Till summary ${loc}`, [
      ...p.map((r): [string, number] => [TENDER_ACCOUNT[r.method] ?? 'bank', Number(r.amount)]),
      ['receivables', net + tax - paid],
      ['sales', 0, net],
      ['tax', 0, tax],
    ]);
  }
  for (const c of await q<{ day: string; number: string; d: number }>(tx, sql`
    select (closed_at at time zone 'Asia/Dili')::date::text as day, number, discrepancy_cents as d from cash_sessions
    where training = false and discrepancy_cents <> 0 and (closed_at at time zone 'Asia/Dili')::date ${range}`)) {
    const d = Number(c.d);
    add(c.day, 'till', c.number, d < 0 ? 'Cash short' : 'Cash over', [['cash', d], ['cash_over_short', -d]]);
  }

  // Cost of goods sold, per month at the cost recorded on each line
  for (const m of await q<{ month: string; last: string; cost: number }>(tx, sql`
    select to_char((o.created_at at time zone 'Asia/Dili')::date, 'YYYY-MM') as month, least(max((o.created_at at time zone 'Asia/Dili')::date), ${to}::date)::text as last, sum(ol.cost_cents)::bigint as cost
    from orders o join order_lines ol on ol.order_id = o.id where o.training = false and o.status <> 'cancelled' and (o.created_at at time zone 'Asia/Dili')::date ${range} group by 1`)) {
    add(m.last, 'cogs', `COGS-${m.month}`, `Cost of goods sold ${m.month}`, [['cogs', Number(m.cost)], ['inventory', 0, Number(m.cost)]]);
  }

  // Customer returns, on the day they close. On account the credit note reverses the sale, so only the goods move here.
  for (const r of await q<{ day: string; number: string; refund_to: string; on_account: boolean; refund: number; tax: number; cost: number }>(tx, sql`
    select (r.closed_at at time zone 'Asia/Dili')::date::text as day, r.number, r.refund_to, bool_or(${onAccount}) as on_account, sum(rl.refund_cents)::bigint as refund,
      sum(round(ol.tax_cents::numeric * rl.quantity / ol.quantity))::bigint as tax,
      sum(case when rl.disposition in ('restocked', 'damaged') then round(ol.cost_cents::numeric * rl.quantity / ol.quantity) else 0 end)::bigint as cost
    from returns r join return_lines rl on rl.return_id = r.id join order_lines ol on ol.id = rl.order_line_id join orders o on o.id = r.order_id
    where r.status = 'closed' and o.training = false and (r.closed_at at time zone 'Asia/Dili')::date ${range} group by r.id, 1, 2, 3`)) {
    const refund = r.on_account ? 0 : Number(r.refund), tax = refund ? Math.min(Number(r.tax), refund) : 0;
    add(r.day, 'return', r.number, `Customer return ${r.number}`, [
      ['sales', refund - tax], ['tax', tax], [r.refund_to === 'store_credit' ? 'store_credit' : 'receivables', 0, refund],
      ['inventory', Number(r.cost)], ['cogs', 0, Number(r.cost)],
    ]);
  }

  // Purchasing
  for (const r of await q<{ day: string; number: string; ref: string; value: number }>(tx, sql`
    select r.received_on::text as day, po.number, tr.number as ref, sum(rl.accepted * coalesce(rl.landed_unit_usd_cents, 0))::bigint as value
    from receipts r join receipt_lines rl on rl.receipt_id = r.id join purchase_orders po on po.id = r.po_id join transfers tr on tr.id = r.transfer_id
    where r.received_on ${range} group by r.id, 1, 2, 3`)) {
    add(r.day, 'receipt', `${r.number}/${r.ref}`, `Goods received ${r.number}`, [['inventory', Number(r.value)], ['grni', 0, Number(r.value)]]);
  }
  for (const a of await q<{ day: string; number: string; in_stock: number; sold: number }>(tx, sql`
    select (ca.created_at at time zone 'Asia/Dili')::date::text as day, po.number, sum(ca.in_stock_usd_cents)::bigint as in_stock, sum(ca.sold_usd_cents)::bigint as sold
    from cost_adjustments ca join purchase_orders po on po.id = ca.po_id where (ca.created_at at time zone 'Asia/Dili')::date ${range} group by ca.extra_cost_id, 1, 2`)) {
    add(a.day, 'landed', a.number, `Landed cost adjustment ${a.number}`, [['inventory', Number(a.in_stock)], ['cogs', Number(a.sold)], ['grni', 0, Number(a.in_stock) + Number(a.sold)]]);
  }
  for (const r of await q<{ day: string; number: string; value: number }>(tx, sql`
    select (r.sent_at at time zone 'Asia/Dili')::date::text as day, r.number, sum(l.quantity * coalesce(l.unit_cost_usd_cents, 0))::bigint as value
    from returns_to_supplier r join rts_lines l on l.rts_id = r.id where r.sent_at is not null and (r.sent_at at time zone 'Asia/Dili')::date ${range} group by r.id, 1, 2`)) {
    add(r.day, 'rts', r.number, `Returned to supplier ${r.number}`, [['grni', Number(r.value)], ['inventory', 0, Number(r.value)]]);
  }
  for (const b of await q<{ day: string; number: string; kind: string; ref: string; supplier: string; currency: string; total: number; usd: number }>(tx, sql`
    select b.bill_date::text as day, b.number, b.kind, b.supplier_ref as ref, s.code as supplier, b.currency, b.total, b.costed_usd_cents as usd
    from supplier_bills b join suppliers s on s.id = b.supplier_id where b.status <> 'void' and b.bill_date ${range}`)) {
    const usd = Number(b.usd), orig = Number(b.total);
    const desc = `${b.kind === 'credit' ? 'Supplier credit' : 'Supplier bill'} ${b.supplier} ${b.ref}`;
    if (b.kind === 'credit') add(b.day, 'bill', b.number, desc, [['payables', usd, 0, b.currency, -orig], ['grni', 0, usd]]);
    else add(b.day, 'bill', b.number, desc, [['grni', usd], ['payables', 0, usd, b.currency, orig]]);
  }
  for (const p of await q<{ day: string; number: string; currency: string; amount: number; usd: number; costed: number; fx: number }>(tx, sql`
    select p.paid_on::text as day, p.number, p.currency, p.amount, p.usd_cents as usd, sum(a.costed_usd_cents)::bigint as costed, sum(a.fx_gain_cents)::bigint as fx
    from supplier_payments p join supplier_allocations a on a.payment_id = p.id where p.paid_on ${range} group by p.id, 1, 2, 3, 4, 5`)) {
    add(p.day, 'supplier_payment', p.number, `Supplier payment ${p.number}`, [['payables', Number(p.costed), 0, p.currency, Number(p.amount)], ['bank', 0, Number(p.usd)], ['fx', 0, Number(p.fx)]]);
  }
  for (const a of await q<{ day: string; number: string; fx: number }>(tx, sql`
    select (a.created_at at time zone 'Asia/Dili')::date::text as day, c.number, sum(a.fx_gain_cents)::bigint as fx
    from supplier_allocations a join supplier_bills c on c.id = a.credit_id join supplier_bills b on b.id = a.bill_id
    where b.kind = 'bill' and a.fx_gain_cents <> 0 and (a.created_at at time zone 'Asia/Dili')::date ${range} group by 1, 2`)) {
    add(a.day, 'bill', `${a.number}/fx`, 'Exchange difference on supplier credit applied', [['payables', Number(a.fx)], ['fx', 0, Number(a.fx)]]);
  }

  // Customer accounts
  for (const i of await q<{ day: string; number: string; company: string; sub: number; tax: number }>(tx, sql`
    select i.issued_on::text as day, i.number, c.code as company, i.subtotal_cents as sub, i.tax_cents as tax from invoices i join companies c on c.id = i.company_id where i.status <> 'void' and i.issued_on ${range}`)) {
    add(i.day, 'invoice', i.number, `Invoice ${i.company}`, [['receivables', Number(i.sub) + Number(i.tax)], ['sales', 0, Number(i.sub)], ['tax', 0, Number(i.tax)]]);
  }
  for (const c of await q<{ day: string; number: string; company: string; amount: number }>(tx, sql`
    select n.issued_on::text as day, n.number, c.code as company, n.amount_cents as amount from credit_notes n join companies c on c.id = n.company_id where n.issued_on ${range}`)) {
    add(c.day, 'credit_note', c.number, `Credit note ${c.company}`, [['sales', Number(c.amount)], ['receivables', 0, Number(c.amount)]]);
  }
  for (const p of await q<{ day: string; number: string; company: string; method: string; amount: number }>(tx, sql`
    select p.received_on::text as day, p.number, c.code as company, p.method, p.amount_cents as amount from customer_payments p join companies c on c.id = p.company_id where p.received_on ${range}`)) {
    add(p.day, 'customer_receipt', p.number, `Payment from ${p.company}`, [[TENDER_ACCOUNT[p.method] ?? 'bank', Number(p.amount)], ['receivables', 0, Number(p.amount)]]);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.journal.localeCompare(b.journal) || a.reference.localeCompare(b.reference));
}

export const JOURNAL_HEADER = ['date', 'journal', 'reference', 'account', 'account_code', 'debit', 'credit', 'currency', 'original_amount', 'description'];
export const journalRow = (l: JournalLine) => [l.date, l.journal, l.reference, l.account, l.code, (l.debit / 100).toFixed(2), (l.credit / 100).toFixed(2), l.currency, l.original == null ? '' : (l.original / 100).toFixed(2), l.description];
