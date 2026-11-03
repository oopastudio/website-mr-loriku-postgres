import 'server-only';
import { can, type Actor } from '@/lib/permissions';
import { reportAccess } from './reports/access';

// Who can open the back-office pages whose access is more than one permission. The pages check these and the
// sidebar uses the same functions, so a menu item is shown exactly when its page opens.

const any = (a: Actor, ps: Parameters<typeof can>[1][]) => ps.some((p) => can(a, p));
const reports = (a: Actor) => reportAccess(a).keys;

/** Supplier bills: those who pay them, and those who see the aged payables report. */
export const canBills = (a: Actor) => can(a, 'supplier.bill_pay') || reports(a).includes('payables');
/** Customer accounts: invoicing, credit, approval, and those who see the aged receivables report. */
export const canAccounts = (a: Actor) => any(a, ['invoice.create', 'credit.manage', 'credit.release', 'account.approve']) || reports(a).includes('receivables');
/** Insights mixes sales, stock and profit: only for those who see both the product and the profit reports. */
export const canInsights = (a: Actor) => reports(a).includes('profit') && reports(a).includes('products');
/** Stock counts: those who count or approve, and the Accountant for the stock value they change. */
export const canCounts = (a: Actor) => any(a, ['stock.count.submit', 'stock.count.approve', 'cost.edit']);
export const canTransfers = (a: Actor) => any(a, ['transfer.create', 'transfer.receive']);
export const canReplenishment = (a: Actor) => can(a, 'transfer.create');
/** Reorder suggestions: those who act on them, by moving stock or drafting a purchase order. */
export const canReorder = (a: Actor) => any(a, ['transfer.create', 'po.draft']);
/** The roles matrix: those who give people roles. */
export const canRoles = (a: Actor) => any(a, ['staff.manage', 'settings.manage']);
export const canDockets = (a: Actor) => any(a, ['order.pick_pack_dispatch', 'delivery.record']);
/** Customer returns: those who take returns or manage orders. */
export const canReturns = (a: Actor) => any(a, ['return.create', 'order.manage']);
export const canTenders = (a: Actor) => can(a, 'tender.manage');
