import { and, eq, like } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { invoices } from '@/modules/customers/schema';
import { applyAccountCredit, createCompany, createCreditNote, createInvoice, recordCustomerPayment } from '@/modules/customers/service';
import { oldestDay, olderMonthsWithPostings } from '@/modules/finance/periods';
import { bankLines } from '@/modules/finance/schema';
import { FinanceError, importStatement, isLockConflict, matchLine, matchLineToSales, parseAmountCents, parseStatement } from '@/modules/finance/service';
import { assignRole, deactivateStaff, resetCredentials } from '@/modules/identity/admin';
import { addDays, diliDay } from '@/modules/platform/fx';
import { createBill, recordSupplierPayment } from '@/modules/purchasing/payables';
import { createSupplier } from '@/modules/purchasing/service';
import type { Actor } from '@/lib/permissions';
import { freshStaff, seededActor, uid } from './helpers';

// QA loop 2026-12-03, L1: finance, accounts and staff findings (F-1 to F-17).

let owner: Actor;
let accountant: Actor;
const today = diliDay();

beforeAll(async () => {
  owner = await seededActor('owner');
  accountant = await seededActor('accountant');
});

describe('F-1 dates have a floor, and a supplier payment comes after its bill', () => {
  it('refuses a customer payment, invoice and credit note dated more than a year back', async () => {
    const c = await createCompany(owner, { name: `QA fin ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 0 });
    await expect(recordCustomerPayment(accountant, { companyId: c.id, receivedOn: '1999-01-01', method: 'bank_transfer', amountCents: 100 })).rejects.toThrow(/more than a year ago/);
    await expect(createInvoice(accountant, { companyId: c.id, issuedOn: addDays(oldestDay(), -1), lines: [{ description: 'Polo', quantity: 1, unitPriceCents: 100 }] })).rejects.toThrow(/more than a year ago/);
    await expect(createCreditNote(accountant, { companyId: c.id, amountCents: 100, reason: 'x', issuedOn: '2001-05-05' })).rejects.toThrow(/more than a year ago/);
    // Inside the year is fine
    const p = await recordCustomerPayment(accountant, { companyId: c.id, receivedOn: addDays(today, -30), method: 'bank_transfer', amountCents: 100 });
    expect(p.payment.amountCents).toBe(100);
  });

  it('refuses an old bill and a supplier payment dated before its bill', async () => {
    const s = await createSupplier(owner, { name: `QA fin supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    await expect(createBill(accountant, { supplierId: s.id, supplierRef: `OLD-${uid()}`, billDate: '1999-06-01', lines: [{ description: 'Thread', quantity: 1, unitCost: 100 }] })).rejects.toThrow(/more than a year ago/);
    const bill = await createBill(accountant, { supplierId: s.id, supplierRef: `INV-${uid()}`, billDate: today, lines: [{ description: 'Thread', quantity: 1, unitCost: 500 }] });
    const pay = { supplierId: s.id, currency: 'USD', amount: 500, usdCents: 500, allocations: [{ billId: bill.id, amount: 500 }] };
    await expect(recordSupplierPayment(accountant, { ...pay, paidOn: '1999-01-01' })).rejects.toThrow(/more than a year ago/);
    await expect(recordSupplierPayment(accountant, { ...pay, paidOn: addDays(today, -3) })).rejects.toThrow(/before the date of/);
    const ok = await recordSupplierPayment(accountant, { ...pay, paidOn: today });
    expect(ok.payment.amount).toBe(500);
  });

  it('lists older months that hold postings so they can still be closed', async () => {
    const months = await withOrg((tx) => olderMonthsWithPostings(tx, '2000-01'));
    expect(months.every((m) => /^\d{4}-\d{2}$/.test(m) && m < '2000-01')).toBe(true);
    const recent = await withOrg((tx) => olderMonthsWithPostings(tx, today.slice(0, 7)));
    expect(recent.every((m) => m < today.slice(0, 7))).toBe(true);
  });
});

describe('F-2 to F-4 bank statement import', () => {
  it('reads thousands separators and decimal commas, and refuses what it cannot read', () => {
    expect(parseAmountCents('1,234.56')).toBe(123456);
    expect(parseAmountCents('1.234,56')).toBe(123456);
    expect(parseAmountCents('48,40')).toBe(4840);
    expect(parseAmountCents('$50.00')).toBe(5000);
    expect(parseAmountCents('(12.00)')).toBe(-1200);
    expect(parseAmountCents('1.234')).toBeNull();
    expect(parseAmountCents('abc')).toBeNull();
    const csv = 'Date,Description,Reference,Amount\n03/12/2026,Unquoted thousands,,1,234.56\n03/12/2026,Euro format,,"1.234,56"\n';
    expect(parseStatement(csv).map((l) => l.amountCents)).toEqual([123456, 123456]);
    // A semicolon file with decimal commas
    expect(parseStatement('Date;Description;Amount\n03/12/2026;Transfer;1.234,56\n')[0].amountCents).toBe(123456);
    // Month-first dates and impossible dates stop the file, naming the row
    expect(() => parseStatement('Date,Description,Amount\n12/31/2026,US date,11.00\n')).toThrow(/row 2 \(date “12\/31\/2026”/);
    expect(() => parseStatement('Date,Description,Amount\n03/12/2026,Bad,abc\n')).toThrow(/Nothing was imported/);
    expect(() => parseStatement('Date,Description,Amount\n31/12/2099,Future,10.00\n')).toThrow(/in the future/);
    // Debit-only rows and rows without a date are still skipped quietly
    expect(parseStatement('Date,Description,Debit,Credit\n03/11/2026,Fee,1.00,\n,Closing balance,,99.00\n')).toEqual([]);
  });

  it('keeps two identical transfers in one statement, and a re-import adds nothing', async () => {
    const d = today.split('-').reverse().join('/');
    const desc = `QA fin TRANSFER ${uid()}`;
    const csv = `Date,Description,Reference,Amount\n${d},${desc},,50.00\n${d},${desc},,50.00\n`;
    const first = await importStatement(accountant, { account: 'BNCTL', fileName: 'a.csv', csv });
    expect(first).toMatchObject({ lines: 2, newLines: 2 });
    const rows = await withOrg((tx) => tx.select().from(bankLines).where(eq(bankLines.description, desc)));
    expect(rows).toHaveLength(2);
    const again = await importStatement(accountant, { account: 'BNCTL', fileName: 'a.csv', csv });
    expect(again).toMatchObject({ lines: 2, newLines: 0, matched: 0 });
    // A later statement that overlaps with one copy adds nothing; a third copy is new
    const third = await importStatement(accountant, { account: 'BNCTL', fileName: 'b.csv', csv: `${csv}${d},${desc},,50.00\n` });
    expect(third).toMatchObject({ lines: 3, newLines: 1 });
  });
});

describe('F-5 two tabs at once', () => {
  it('recognises a deadlock or lock wait, also when wrapped', () => {
    expect(isLockConflict({ code: 'ER_LOCK_DEADLOCK', errno: 1213 })).toBe(true);
    expect(isLockConflict(Object.assign(new Error('Failed query'), { cause: { errno: 1205 } }))).toBe(true);
    expect(isLockConflict(new Error('boom'))).toBe(false);
  });
});

describe('F-6, F-16 invoice entry', () => {
  it('refuses huge, zero and negative invoices with a message that says what to fix', async () => {
    const c = await createCompany(owner, { name: `QA fin inv ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 0 });
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Huge', quantity: 999999, unitPriceCents: 9999999900 }] })).rejects.toThrow(/more than \$10,000,000/);
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Free', quantity: 1, unitPriceCents: 0 }] })).rejects.toThrow(/\$0\.00/);
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Minus', quantity: 1, unitPriceCents: -500 }] })).rejects.toThrow(/Line 1: the price can’t be below zero/);
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'No qty', quantity: 0, unitPriceCents: 500 }] })).rejects.toThrow(/Line 1: enter the quantity/);
    await expect(createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Third of a cent', quantity: 3, unitPriceCents: NaN }] })).rejects.toThrow(/dollars and cents/);
    await expect(recordCustomerPayment(accountant, { companyId: c.id, method: 'cash', amountCents: 5_000_000_000 })).rejects.toThrow(/more than/);
  });
});

describe('F-7 credit on the account pays open invoices', () => {
  it('applies unallocated payments to the open invoice', async () => {
    const c = await createCompany(owner, { name: `QA fin credit ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 0 });
    await recordCustomerPayment(accountant, { companyId: c.id, method: 'cash', amountCents: 3000 }); // nothing to pay yet: stays on account
    const inv = await createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Polo', quantity: 2, unitPriceCents: 2000 }] });
    expect(await applyAccountCredit(accountant, c.id)).toBe(3000);
    const [after] = await withOrg((tx) => tx.select().from(invoices).where(eq(invoices.id, inv.id)));
    expect(after).toMatchObject({ status: 'part_paid', paidCents: 3000 });
    await expect(applyAccountCredit(accountant, c.id)).rejects.toThrow(/no credit/);
    await expect(applyAccountCredit(await seededActor('logistics'), c.id)).rejects.toThrow();
  });
});

describe('F-14, F-15 staff', () => {
  it('refuses a new PIN for someone deactivated, and the same role twice', async () => {
    const { staff: s } = await freshStaff(owner, 'cashier');
    await expect(assignRole(owner, s.id, 'cashier', null)).rejects.toThrow(/already have that role/);
    await deactivateStaff(owner, s.id);
    await expect(resetCredentials(owner, s.id, { pin: String(1000 + Math.floor(Math.random() * 8999)) })).rejects.toThrow(/deactivated/);
  });
});

describe('F-17 bank matching messages', () => {
  it('asks for a choice when nothing was chosen, and refuses a sale typed twice', async () => {
    const [line] = await withOrg((tx) => tx.select().from(bankLines).where(and(eq(bankLines.status, 'unmatched'), like(bankLines.description, 'QA fin TRANSFER%'))).limit(1));
    await expect(matchLine(accountant, line.id, NaN)).rejects.toThrow(/Choose a waiting transfer/);
    await expect(matchLineToSales(accountant, line.id, 'ORD-26-00260, ORD-26-00260')).rejects.toThrow(FinanceError);
    await expect(matchLineToSales(accountant, line.id, 'ORD-26-00260, ord-26-00260')).rejects.toThrow(/typed twice/);
  });
});

describe('T-20 return approvals', () => {
  it('caps at what the sale can still refund, and carries the approved reason to the line', async () => {
    const { returnableCents, reasonFromApproval } = await import('@/modules/orders/returns');
    const { orderLines, orders } = await import('@/modules/sales/schema');
    const { sql } = await import('drizzle-orm');
    const [o] = await withOrg((tx) => tx.select({ id: orders.id }).from(orders).innerJoin(orderLines, eq(orderLines.orderId, orders.id))
      .where(and(eq(orders.status, 'completed'), sql`${orderLines.fulfilled} > ${orderLines.returned}`)).limit(1));
    const max = await withOrg((tx) => returnableCents(tx, o.id));
    const [{ total }] = await withOrg((tx) => tx.select({ total: sql<number>`sum(${orderLines.totalCents})`.mapWith(Number) }).from(orderLines).where(eq(orderLines.orderId, o.id)));
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThanOrEqual(total);
    expect(await withOrg((tx) => returnableCents(tx, -1))).toBe(0);
    expect(reasonFromApproval('Wrong size')).toBe('wrong_size');
    expect(reasonFromApproval('Warranty')).toBe('warranty');
    expect(reasonFromApproval('Other')).toBeUndefined();
  });
});

describe('O-12 quote free-text approvals', () => {
  it('accepts the free-text reason, so the salesperson needn’t pick a discount reason', async () => {
    const { REASONS } = await import('@/modules/approvals/service');
    expect(REASONS.discount).toContain('Free-text items to check');
    expect(REASONS.return).toContain('Warranty');
  });
});
