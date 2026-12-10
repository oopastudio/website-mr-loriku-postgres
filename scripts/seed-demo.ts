// Demo data for the development database: about two months of trading so every back-office screen has
// something to show. Everything goes through the module services (stock, ledger, approvals and audit stay
// consistent); only dates are moved back afterwards for web orders, which the services stamp "now".
//
//   npm run db:seed-demo            each section checks for its own rows first, so a re-run only fills gaps;
//                                   the setting demo_seeded_at records the last run
//
// Development only: refused when NODE_ENV=production or when the database isn't on this machine.
// Needs the platform seed and test staff first: npm run db:seed -- test-staff
import { config } from 'dotenv';

config({ path: '.env.local', quiet: true });

import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { formatTillSale } from '@/lib/numbering';
import { signStaffToken } from '@/modules/sales/staff-token';
import { products, variants } from '@/modules/catalogue/schema';
import { companies as companyRows } from '@/modules/customers/schema';
import { createCompany, createCreditNote, createInvoice, recordCustomerPayment, runCreditHold } from '@/modules/customers/service';
import { loadActor } from '@/modules/identity/service';
import { staff } from '@/modules/identity/schema';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { applyMovement, createCount, createLot, setCountLine, submitCount } from '@/modules/inventory/service';
import { cancelOrder, handOver, markReady, placeOrder } from '@/modules/orders/checkout';
import { createDocket, dispatchDocket, recordDelivery } from '@/modules/orders/fulfilment';
import { savePromotion } from '@/modules/orders/promotions';
import { convertQuote, createQuote, sendQuote } from '@/modules/orders/quotes';
import { completeReturn, createReturn } from '@/modules/orders/returns';
import { orders, payments } from '@/modules/sales/schema';
import { locations, settings } from '@/modules/platform/schema';
import { diliDay } from '@/modules/platform/fx';
import { suppliers as supplierRows } from '@/modules/purchasing/schema';
import { createBill, recordSupplierPayment } from '@/modules/purchasing/payables';
import { refreshSuggestions } from '@/modules/purchasing/reorder';
import { createPo, createSupplier, decidePo, markOrdered, poWithLines, receivePo, setPoLine, setSupplierItem, submitPo } from '@/modules/purchasing/service';
import { refreshSalesDaily } from '@/modules/reporting/summaries';
import { syncOps, type TillContext, type TillOp } from '@/modules/sales/service';
import { cashSessions, tills } from '@/modules/sales/schema';
import { createShipment, createTender, setTenderDocument } from '@/modules/tenders/service';

/** A drawn line, so the docket shows a signature (the real app stores the PNG the receiver draws). */
const DEMO_SIGNATURE = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzNjAgMTIwIj48cGF0aCBkPSJNMjAgODBjMjAtNDAgNDAtNTAgNTAtMjBzMTAgMzAgMzAtMTAgMzAtNDAgNDAgMCAyMCAzMCA0MC0xMCAzMC0zMCA1MCAxMCAzMCAyMCA2MC0zMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMWEyYjVmIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwvc3ZnPg==';
const ORG = Number(process.env.ORGANISATION_ID ?? 1);
const DAYS = 60;

// A fixed seed so two runs on fresh databases give the same data
let seed = 20261104;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)];
const between = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const dayOffset = (n: number) => diliDay(new Date(Date.now() - n * 86_400_000));
/** A moment on a Dili day (UTC+9) n days ago, at the given local hour and minute. */
const diliAt = (n: number, hour: number, minute = 0) => new Date(`${dayOffset(n)}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+09:00`);

const FIRST = ['Ana', 'Maria', 'João', 'José', 'Filomena', 'Agustinho', 'Rosa', 'Domingos', 'Teresa', 'Mateus', 'Lucia', 'Francisco', 'Joana', 'Abel', 'Celestina', 'Nelson', 'Ermelinda', 'Paulo', 'Natalia', 'Zelia'];
const LAST = ['da Costa', 'Soares', 'Pereira', 'Ximenes', 'Guterres', 'Belo', 'Martins', 'Amaral', 'Fernandes', 'Sarmento', 'Lopes', 'dos Santos', 'Carvalho', 'Freitas', 'Pinto'];
const person = () => `${pick(FIRST)} ${pick(LAST)}`;
const phone = () => `+6707${String(between(0, 9_999_999)).padStart(7, '0')}`;
const emailOf = (name: string) => `${name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.')}${between(1, 99)}@example.tl`;

let failures = 0;
async function step<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    failures++;
    console.warn(`  ! ${label}: ${(e as Error).message}`);
    return undefined;
  }
}

type Item = { variantId: number; stockItemId: number; title: string; price: number };

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo data is never seeded in production.');
  const host = new URL(process.env.DATABASE_URL || 'postgres://x').hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) throw new Error(`Demo data goes only into a database on this machine (the database URL points at ${host}).`);

  /** True when the query returns a row: each section checks for its own data first, so a re-run fills only what is missing. */
  const has = async (q: SQL) => rowsOf(await withOrg((tx) => tx.execute(q), ORG)).length > 0;

  // ---- People ----
  const actor = async (email: string) => withOrg(async (tx) => {
    const [s] = await tx.select().from(staff).where(eq(staff.email, email));
    if (!s) throw new Error('Seed the test staff first: npm run db:seed -- test-staff');
    return loadActor(tx, s);
  }, ORG);
  const [owner, manager, cashier, sales, logistics, accountant] = await Promise.all(['owner', 'manager', 'cashier', 'sales', 'logistics', 'accountant'].map((r) => actor(`${r}@mrloriku.test`)));

  const [shop] = await withOrg((tx) => tx.select().from(locations).where(eq(locations.code, 'DIL-01')), ORG);
  if (!shop) throw new Error('Run npm run db:seed first (no DIL-01 location).');
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shop.code })
    .onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: sql`case when ${settings.value} #>> '{}' = '' then excluded.value else ${settings.value} end` } }), ORG); // only fills an empty setting

  // ---- The items we trade: 160 priced, tracked variants spread over the catalogue ----
  const pool: Item[] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id, title: products.title, price: variants.priceCents })
    .from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(stockItems.tracked, true), gt(variants.priceCents, 50), isNotNull(products.categoryId)))
    .orderBy(sql`md5(cast(${variants.id} as text))`).limit(160), ORG) as Item[];
  if (pool.length < 40) throw new Error('Not enough priced products in the catalogue; import it first (npm run db:import).');
  const fast = pool.slice(0, 40); // sell most days
  const steady = pool.slice(40, 120);
  const slow = pool.slice(120); // stocked, rarely sold: shows under slow movers
  console.log(`Items: ${pool.length}`);

  // ---- Opening stock, ~62 days ago, at about 55% of the shelf price ----
  if (!(await has(sql`select 1 from lots where note = 'Opening stock' limit 1`))) await withOrg(async (tx) => {
    for (const [i, it] of pool.entries()) {
      const qty = i < 40 ? between(80, 200) : i < 120 ? between(20, 60) : between(10, 30);
      const expiresOn = i % 9 === 0 ? dayOffset(-between(10, 40)) : i % 4 === 0 ? dayOffset(-between(200, 600)) : null;
      const lot = await createLot(tx, owner, { stockItemId: it.stockItemId, expiresOn, note: 'Opening stock' });
      await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: it.stockItemId, locationId: shop.id, lotId: lot.id, deltas: { available: qty } }]);
      await tx.update(stockItems).set({ avgCostCents: Math.round(it.price * (0.45 + rand() * 0.2)) }).where(eq(stockItems.id, it.stockItemId));
    }
  }, ORG);
  console.log('Opening stock: done');

  // ---- Suppliers and purchase orders ----
  const SUPPLIERS = [
    { name: 'Kupang Trading Co.', country: 'ID', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 14, phone: '+62 380 821 455', email: 'sales@kupangtrading.example' },
    { name: 'Surabaya Garments', country: 'ID', defaultCurrency: 'USD', termsDays: 45, leadTimeDays: 28, email: 'orders@sbygarments.example' },
    { name: 'Darwin Office Supplies', country: 'AU', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 10, phone: '+61 8 8981 2200', email: 'accounts@darwinoffice.example' },
    { name: 'Guangzhou Uniform Factory', country: 'CN', defaultCurrency: 'USD', termsDays: 0, leadTimeDays: 45, email: 'export@gzuniform.example' },
    { name: 'Dili Wholesale Lda', country: 'TL', defaultCurrency: 'USD', termsDays: 14, leadTimeDays: 2, phone: '+670 7723 1188', email: 'dili.wholesale@example.tl' },
    { name: 'Singapore Print & Stitch', country: 'SG', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 21, email: 'hello@sgprintstitch.example' },
  ];
  const suppliers: Awaited<ReturnType<typeof createSupplier>>[] = [];
  const newSuppliers = !(await has(sql`select 1 from suppliers where name = ${SUPPLIERS[0].name}`));
  for (const s of SUPPLIERS) {
    const [existing] = await withOrg((tx) => tx.select().from(supplierRows).where(eq(supplierRows.name, s.name)), ORG);
    const r = existing ?? (await step(`supplier ${s.name}`, () => createSupplier(owner, s)));
    if (r) suppliers.push(r);
  }
  if (newSuppliers) for (const [i, it] of pool.entries()) {
    const sup = suppliers[i % suppliers.length];
    await step('supplier item', () => setSupplierItem(owner, sup.id, { stockItemId: it.stockItemId, supplierSku: `${sup.name.slice(0, 3).toUpperCase()}-${1000 + i}`, casePack: pick([1, 6, 12, 24]), leadTimeDays: sup.leadTimeDays, lastCost: Math.round(it.price * 0.5), preferred: true }));
  }

  // Each PO: a manager drafts, the owner approves, logistics receives (whoever drafts can't receive)
  const poPlan: { sup: number; state: 'draft' | 'submitted' | 'approved' | 'ordered' | 'partial' | 'received' | 'billed' | 'paid'; ago: number }[] = [
    { sup: 0, state: 'paid', ago: 50 }, { sup: 1, state: 'paid', ago: 44 }, { sup: 4, state: 'billed', ago: 30 }, { sup: 2, state: 'billed', ago: 21 },
    { sup: 4, state: 'received', ago: 9 }, { sup: 3, state: 'partial', ago: 6 }, { sup: 5, state: 'ordered', ago: 4 }, { sup: 0, state: 'approved', ago: 2 },
    { sup: 1, state: 'submitted', ago: 1 }, { sup: 2, state: 'draft', ago: 0 },
  ];
  const order = ['draft', 'submitted', 'approved', 'ordered', 'partial', 'received', 'billed', 'paid'];
  const reached = (s: string, want: string) => order.indexOf(s) >= order.indexOf(want);
  if (!(await has(sql`select 1 from purchase_orders where reference like 'Restock %' limit 1`))) for (const p of poPlan) {
    const sup = suppliers[p.sup];
    if (!sup) continue;
    await step(`PO for ${sup.name}`, async () => {
      const po = await createPo(manager, { supplierId: sup.id, destinationId: shop.id, currency: 'USD', reference: `Restock ${dayOffset(p.ago)}`, expectedOn: dayOffset(p.ago - sup.leadTimeDays) });
      const lines = pool.filter((_, i) => i % suppliers.length === p.sup).slice(0, between(4, 9));
      for (const it of lines) await setPoLine(manager, po.id, { stockItemId: it.stockItemId, quantity: pick([12, 24, 36, 48, 60]), unitCost: Math.round(it.price * (0.42 + rand() * 0.15)) });
      if (!reached(p.state, 'submitted')) return;
      await submitPo(manager, po.id);
      if (!reached(p.state, 'approved')) return;
      await decidePo(owner, po.id, 'approve', 'Fine, go ahead.');
      if (!reached(p.state, 'ordered')) return;
      await markOrdered(manager, po.id);
      if (!reached(p.state, 'partial')) return;
      const poLines = (await withOrg((tx) => poWithLines(tx, po.id), ORG))!.lines;
      const receivedOn = dayOffset(Math.max(0, p.ago - 3));
      const partial = p.state === 'partial';
      await receivePo(logistics, po.id, {
        idempotencyKey: randomUUID(), receivedOn,
        lines: poLines.map((l, i) => {
          const qty = partial ? Math.floor(l.quantity / 2) : l.quantity;
          const reject = !partial && i === 0 ? 2 : 0;
          return { poLineId: l.id, accept: qty - reject, reject, rejectReason: reject ? 'damaged' : undefined, expiresOn: i % 3 === 0 ? dayOffset(-between(120, 500)) : null };
        }),
      });
      if (!reached(p.state, 'billed')) return;
      const bill = await createBill(accountant, { supplierId: sup.id, poId: po.id, supplierRef: `INV-${between(10000, 99999)}`, billDate: dayOffset(Math.max(0, p.ago - 2)), currency: 'USD',
        lines: poLines.map((l, i) => ({ poLineId: l.id, quantity: l.quantity - (i === 0 ? 2 : 0), unitCost: l.unitCost })) });
      if (!reached(p.state, 'paid')) return;
      const amount = bill.total;
      if (amount) await recordSupplierPayment(accountant, { supplierId: sup.id, paidOn: dayOffset(Math.max(0, p.ago - 10)), currency: 'USD', amount, usdCents: amount, method: 'bank_transfer', reference: `BNU ${between(100000, 999999)}`, allocations: [{ billId: bill.id, amount }] });
    });
  }
  console.log(`Suppliers: ${suppliers.length}, purchase orders: ${poPlan.length}`);

  // ---- 60 days of till sales on T1, a session a day ----
  const [till] = await withOrg((tx) => tx.select().from(tills).where(eq(tills.code, `${shop.code}-T1`)), ORG);
  if (till && !(await has(sql`select 1 from orders where till_id = ${till.id} limit 1 offset 50`))) {
    await withOrg((tx) => tx.update(cashSessions).set({ status: 'closed', closedAt: new Date() }).where(and(eq(cashSessions.tillId, till.id), eq(cashSessions.status, 'open'))), ORG);
    const ctx: TillContext = { till, deviceId: till.deviceId!, organisationId: ORG, locationCode: shop.code };
    let seq = till.lastSaleSeq;
    let saleCount = 0;
    for (let n = DAYS; n >= 0; n--) {
      const weekday = diliAt(n, 12).getUTCDay(); // Dili noon is still the same calendar day in UTC
      if (weekday === 0) continue; // closed on Sundays
      const sessionId = randomUUID();
      const who = n % 3 === 0 ? manager.staffId : cashier.staffId;
      const staffToken = signStaffToken(ctx, who); // online till work carries the signed staff token
      // One op at a time: the till refuses a sale for stock the shelf no longer has (29 Nov test, R2-H3), so the
      // expected cash counts only the sales that went through and the day still closes cleanly (30 Nov)
      const send = async (op: TillOp) => { const [r] = await syncOps(ctx, [op]); if (!r.ok) { failures++; console.warn(`  ! till ${dayOffset(n)}: ${r.error}`); } return r.ok; };
      if (!(await send({ kind: 'open_session', id: sessionId, staffId: who, staffToken, at: diliAt(n, 8, 30).toISOString(), floatCents: 10000, training: false }))) continue;
      let cash = 10000;
      let skipped = 0;
      const count = (weekday === 6 ? between(14, 24) : between(6, 16)) + (n < 10 ? 3 : 0);
      for (let k = 0; k < count; k++) {
        const at = diliAt(n, 9 + Math.floor((k / count) * 8), between(0, 59));
        if (at > new Date()) break; // today stops at the current time
        const lines = Array.from({ length: between(1, 4) }, () => {
          const it = rand() < 0.65 ? pick(fast) : rand() < 0.95 ? pick(steady) : pick(slow);
          return { variantId: it.variantId, quantity: pick([1, 1, 1, 2, 2, 3, 5]), unitPriceCents: it.price, discountCents: 0 };
        });
        const total = lines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
        const method = rand() < 0.7 ? 'cash' : rand() < 0.6 ? 'bank_transfer' : 'wallet';
        const id = randomUUID();
        const ok = await send({ kind: 'sale', id, number: formatTillSale(till.code, ++seq, at), sessionId, staffId: who, staffToken, at: at.toISOString(), lines, cartDiscountCents: 0, payments: [{ method, amountCents: total, ...(method === 'cash' ? { tenderedCents: Math.ceil(total / 500) * 500 } : { reference: `${method === 'wallet' ? 'TP' : 'BNU'}${between(100000, 999999)}` }) }], training: false, offline: false, approvals: [], offlineApprovals: [] });
        if (!ok) { skipped++; continue; }
        if (method === 'cash') cash += total;
        saleCount++;
      }
      const short = rand() < 0.12 ? between(100, 800) : 0; // the odd shortfall shows on the cash reports
      if (n > 0) await send({ kind: 'close_session', id: randomUUID(), sessionId, staffId: who, staffToken, at: diliAt(n, 17, 45).toISOString(), countedCents: cash - short, note: short ? 'Counted twice, still short.' : undefined });
      if (skipped) failures -= skipped; // an item sold out is expected trading, not a failed step
    }
    await withOrg((tx) => tx.update(tills).set({ lastSaleSeq: seq }).where(eq(tills.id, till.id)), ORG);
    console.log(`Till sales: ${saleCount} (today's session left open)`);
  }

  // ---- Two returns on older till sales: one refunded from today's drawer, one waiting ----
  const [drawer] = till ? await withOrg((tx) => tx.select().from(cashSessions).where(and(eq(cashSessions.tillId, till.id), eq(cashSessions.status, 'open'))), ORG) : [];
  if (drawer && !(await has(sql`select 1 from returns limit 1`))) {
    const back = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select id from orders where till_id = ${till.id} and status = 'completed' and created_at < now() - interval '20 days' order by created_at limit 2`), ORG));
    for (const [i, o] of back.entries()) {
      await step('return', async () => {
        const r = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select id from order_lines where order_id = ${o.id} order by position limit 1`), ORG));
        const ret = await createReturn({ staff: manager, source: 'back_office' }, { orderId: Number(o.id), lines: [{ orderLineId: Number(r[0].id), quantity: 1, reason: i === 0 ? 'faulty' : 'wrong_size' }], refundTo: 'original', note: i === 0 ? 'Zip broken after two days.' : 'Wrong size for the child.' });
        if (i === 0) {
          const rl = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select id from return_lines where return_id = ${ret.id}`), ORG));
          await completeReturn(manager, ret.id, { dispositions: rl.map((x) => ({ returnLineId: Number(x.id), disposition: 'damaged' as const })), cashSessionId: drawer.id });
        }
      });
    }
  }

  // ---- Business and reseller accounts with invoices on terms (the two schools buy on a business account) ----
  const COMPANIES = [
    { name: 'Escola Secundária Nicolau Lobato', type: 'business', paymentTermsDays: 30, creditLimitCents: 500000, address: 'Rua de Becora, Dili' },
    { name: 'Colégio Santo Inácio de Loiola', type: 'business', paymentTermsDays: 30, creditLimitCents: 400000, address: 'Kasait, Liquiçá' },
    { name: 'Timor Plaza Offices Lda', type: 'business', paymentTermsDays: 14, creditLimitCents: 250000, address: 'Timor Plaza, Comoro' },
    { name: 'Ministério da Saúde: Logística', type: 'business', paymentTermsDays: 45, creditLimitCents: 1500000, address: 'Rua de Caicoli, Dili' },
    { name: 'Hotel Esplanada', type: 'business', paymentTermsDays: 30, creditLimitCents: 300000, address: 'Avenida de Portugal, Dili' },
    { name: 'Loja Baucau Unidade', type: 'reseller', paymentTermsDays: 14, creditLimitCents: 200000, address: 'Mercado Municipal, Baucau' },
    { name: 'Maliana Kiosk Network', type: 'reseller', paymentTermsDays: 7, creditLimitCents: 80000, address: 'Maliana, Bobonaro' },
    { name: 'ONG Ba Futuru', type: 'business', paymentTermsDays: 30, creditLimitCents: 200000, address: 'Farol, Dili' },
  ] as const;
  const companies: Awaited<ReturnType<typeof createCompany>>[] = [];
  const newCompanies = !(await has(sql`select 1 from companies where name = ${COMPANIES[0].name}`));
  for (const c of COMPANIES) {
    const [existing] = await withOrg((tx) => tx.select().from(companyRows).where(eq(companyRows.name, c.name)), ORG);
    if (existing) { companies.push(existing); continue; }
    const r = await step(`company ${c.name}`, () => createCompany(owner, { ...c, phone: phone(), email: `accounts@${c.name.toLowerCase().replace(/[^a-z]+/g, '').slice(0, 14)}.example.tl`, taxNumber: String(between(1_000_000, 9_999_999)) }));
    if (r) companies.push(r);
  }
  if (newCompanies) for (const [ci, c] of companies.entries()) {
    for (let k = 0; k < between(2, 5); k++) {
      const ago = between(3, 58);
      const lines = Array.from({ length: between(1, 4) }, () => { const it = pick(steady); return { description: it.title, variantId: it.variantId, quantity: pick([10, 20, 25, 50, 100]), unitPriceCents: Math.round(it.price * 0.9) }; });
      const inv = await step(`invoice for ${c.name}`, () => createInvoice(accountant, { companyId: c.id, issuedOn: dayOffset(ago), customerPo: `PO ${between(100, 999)}/${new Date().getFullYear()}`, lines }));
      if (!inv) continue;
      const total = (inv as { totalCents: number }).totalCents;
      // Most paid on time; Maliana (index 6) and one school invoice left overdue, so the credit hold shows
      if (ci !== 6 && !(ci === 1 && k === 0) && ago > c.paymentTermsDays * 0.6) {
        await step('customer payment', () => recordCustomerPayment(accountant, { companyId: c.id, receivedOn: dayOffset(Math.max(0, ago - between(5, c.paymentTermsDays))), method: 'bank_transfer', reference: `BNU ${between(100000, 999999)}`, amountCents: total, invoiceIds: [inv.id] }));
      }
    }
  }
  if (newCompanies && companies[4]) await step('credit note', () => createCreditNote(accountant, { companyId: companies[4].id, amountCents: 4500, reason: 'Two towels returned with stitching faults.' }));
  await withOrg((tx) => runCreditHold(tx, ORG), ORG);
  console.log(`Accounts: ${companies.length}`);

  // ---- Web and phone orders: some collected, some waiting, one cancelled, a few delivered ----
  // Only variants sold online (the till sells every variant; the portal only those marked available)
  const onSale = new Set((await withOrg((tx) => tx.select({ id: variants.id }).from(variants).where(and(inArray(variants.id, pool.map((p) => p.variantId)), eq(variants.available, true))), ORG)).map((r) => r.id));
  const webFast = fast.filter((i) => onSale.has(i.variantId));
  const webSteady = steady.filter((i) => onSale.has(i.variantId));
  const [{ n: webDone }] = rowsOf<{ n: number }>(await withOrg((tx) => tx.execute(sql`select count(*) as n from orders where customer_email like '%@example.tl'`), ORG));
  const webOrders: { id: number; ago: number; k: number }[] = [];
  for (let k = webDone; k < 24 && webFast.length && webSteady.length; k++) {
    const name = person();
    const delivery = k % 5 === 0;
    const r = await step('web order', () => placeOrder(null, {
      clientId: randomUUID(), lines: Array.from({ length: between(1, 3) }, () => ({ variantId: pick(rand() < 0.6 ? webFast : webSteady).variantId, quantity: between(1, 3) })),
      fulfilment: delivery ? 'delivery' : 'pickup', deliveryAddress: delivery ? `Rua ${pick(['de Colmera', 'de Bidau', 'de Becora'])} ${between(1, 120)}` : null, area: delivery ? pick(['Colmera', 'Bidau', 'Becora']) : null,
      paymentMethod: k % 3 === 0 ? 'bank_transfer' : 'pay_at_pickup', name, phone: phone(), email: emailOf(name), note: k % 7 === 0 ? 'Please call before delivering.' : null,
    }, { staff: k % 4 === 0 ? sales : undefined }));
    if (r && !r.duplicate) webOrders.push({ id: r.order.id, ago: Math.floor((k / 24) * 40), k });
  }
  for (const w of webOrders) {
    const k = w.k;
    const ago = 40 - w.ago;
    await step('web order progress', async () => {
      const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, w.id)), ORG);
      if (k === 3) return cancelOrder({ staff: manager }, o.id, 'Customer asked to cancel; found it elsewhere.');
      if (ago <= 2) return; // the newest stay open, waiting to be picked
      if (o.fulfilment === 'pickup') {
        await markReady(logistics, o.id);
        if (ago <= 5) return; // ready, not yet collected
        const owed = o.totalCents - o.paidCents; // a bank transfer not yet matched is paid at the counter instead
        await handOver(cashier, o.id, { code: o.pickupCode!, payment: owed > 0 ? { method: 'cash', amountCents: owed } : null });
      } else {
        const lines = rowsOf<{ id: number; quantity: number }>(await withOrg((tx) => tx.execute(sql`select id, quantity from order_lines where order_id = ${o.id}`), ORG));
        const d = await createDocket(logistics, { orderId: o.id, lines: lines.map((l) => ({ orderLineId: Number(l.id), quantity: l.quantity })), packages: 1 });
        if (ago <= 6) return;
        await dispatchDocket(logistics, d.id, { vehicle: 'Hilux 12-345' });
        await recordDelivery(logistics, d.id, { clientId: randomUUID(), receivedByName: o.customerName ?? 'Customer', signature: DEMO_SIGNATURE, deliveredAt: diliAt(Math.max(0, ago - 1), 14).toISOString() });
      }
    });
    // Move the order back to when it was placed
    await withOrg(async (tx) => {
      const at = diliAt(ago, between(8, 20), between(0, 59));
      await tx.update(orders).set({ createdAt: at }).where(eq(orders.id, w.id));
      await tx.update(payments).set({ createdAt: at }).where(and(eq(payments.orderId, w.id), eq(payments.status, 'awaiting')));
    }, ORG);
  }
  console.log(`Web orders: ${webOrders.length}`);

  // ---- Quotes ----
  // Sales staff need a Manager's approval for discounts, so the manager prices these
  if (!(await has(sql`select 1 from quotes where status <> 'draft' limit 1`))) for (let k = 0; k < 6; k++) {
    const c = companies[k % companies.length];
    await step('quote', async () => {
      const q = await createQuote(manager, {
        companyId: k < 4 ? c?.id : null, customerName: k >= 4 ? person() : undefined, customerPhone: k >= 4 ? phone() : undefined,
        lines: Array.from({ length: between(2, 5) }, () => { const it = pick(steady); return { variantId: it.variantId, title: it.title, quantity: pick([20, 50, 100, 200]), unitPriceCents: Math.round(it.price * 0.85) }; }),
        validUntil: dayOffset(-30), note: k === 0 ? 'Includes school logo embroidery on the left chest.' : undefined,
      });
      if (k >= 2) await sendQuote(manager, q.id);
      if (k === 2) {
        const o = await convertQuote(manager, q.id, { fulfilment: 'delivery', deliveryAddress: 'Rua de Becora, Dili' });
        await withOrg((tx) => tx.update(orders).set({ createdAt: diliAt(5, 10, 15) }).where(eq(orders.id, o.id)), ORG); // a week-old deal, not today's takings
      }
    });
  }

  // ---- Promotions ----
  const nowD = new Date();
  if (!(await has(sql`select 1 from promotions where code = 'ESKOLA10'`))) await step('promotion', () => savePromotion(owner, { name: 'Back to school 10%', code: 'ESKOLA10', kind: 'percent', value: 10, startsAt: diliAt(20, 0), endsAt: diliAt(-25, 23), minSpendCents: 2000, channels: ['portal', 'staff', 'till'], active: true }));
  if (!(await has(sql`select 1 from promotions where name = 'Buy 3 polo shirts, get 1 free'`))) await step('promotion', () => savePromotion(owner, { name: 'Buy 3 polo shirts, get 1 free', kind: 'buy_x_get_y', value: 0, buyQty: 3, getQty: 1, startsAt: nowD, endsAt: diliAt(-60, 23), active: true }));
  if (!(await has(sql`select 1 from promotions where code = 'RDTL5'`))) await step('promotion', () => savePromotion(owner, { name: 'Independence Day $5 off', code: 'RDTL5', kind: 'fixed', value: 500, startsAt: diliAt(-10, 0), endsAt: diliAt(-20, 23), minSpendCents: 5000, active: false }));

  // ---- Tenders and an inbound shipment ----
  const officer = sales.staffId;
  const tendersDone = await has(sql`select 1 from tenders where reference = 'MS/AQ/2026/114'`);
  const t1 = tendersDone ? undefined : await step('tender', () => createTender(owner, { reference: 'MS/AQ/2026/114', title: 'Uniforms for hospital cleaning staff, 600 sets', type: 'tender', salesOfficerId: officer, backupId: manager.staffId, deadline: diliAt(-9, 16), valueCents: 1_850_000, bidSecurityCents: 37_000,
    documents: [{ name: 'Business registration (SERVE)' }, { name: 'Tax clearance certificate' }, { name: 'Priced bill of quantities' }, { name: 'Samples: two sets' }] }));
  if (t1) {
    await step('tender doc', () => setTenderDocument(owner, t1.id, { name: 'Business registration (SERVE)', status: 'ready', responsibleId: officer }));
  }
  if (!tendersDone) await step('tender', () => createTender(owner, { reference: 'RFQ-ME-0931', title: 'Exercise books and pens for 14 primary schools', type: 'rfq', salesOfficerId: officer, deadline: diliAt(-3, 12), valueCents: 640_000, documents: [{ name: 'Price schedule' }, { name: 'Delivery plan by municipality' }] }));
  if (!tendersDone) await step('tender', () => createTender(owner, { reference: 'PNTL/LOG/26-07', title: 'Embroidered caps, 1,200 units', type: 'tender', salesOfficerId: officer, backupId: manager.staffId, deadline: diliAt(-21, 15), valueCents: 960_000 }));
  if (suppliers[3] && !(await has(sql`select 1 from shipments where reference = 'ANL-GZ-DIL-8812'`))) await step('shipment', () => createShipment(owner, { supplierId: suppliers[3].id, origin: 'Guangzhou, CN', method: 'sea', carrier: 'ANL', reference: 'ANL-GZ-DIL-8812', container: 'TCLU 482913-0', eta: dayOffset(-12), lines: [{ description: 'Polo shirts, assorted sizes', quantity: 1200 }] }));

  // ---- A stock count waiting for approval ----
  if (!(await has(sql`select 1 from stock_counts where note like 'Monthly shelf count%'`))) await step('stock count', async () => {
    const c = await createCount(logistics, shop.id, 'Monthly shelf count: aisle 3');
    for (const it of fast.slice(0, 6)) {
      const [lv] = await withOrg((tx) => tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, it.stockItemId), eq(stockLevels.locationId, shop.id))), ORG);
      await setCountLine(logistics, c.id, { stockItemId: it.stockItemId, counted: Math.max(0, (lv?.available ?? 0) - pick([0, 0, 1, 2])) });
    }
    await submitCount(logistics, c.id);
  });

  // ---- Reports and reorder suggestions catch up ----
  await withOrg(async (tx: Tx) => {
    await refreshSalesDaily(tx, ORG, dayOffset(DAYS + 2));
    await refreshSuggestions(tx, ORG);
    await tx.insert(settings).values({ organisationId: ORG, key: 'demo_seeded_at', value: new Date().toISOString() })
      .onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: new Date().toISOString() } });
  }, ORG);

  console.log(failures ? `Done, with ${failures} step(s) skipped (see the warnings above).` : 'Done.');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
