// The permission matrix: spec section 4 plus the additions in section 12, as data (brief A4.3).
// This one table seeds the roles (scripts/seed.ts) and generates the permission tests
// (tests/permissions.test.ts). Change a cell here, re-seed, and the tests follow.
//
// Cell values:
//   'allow'            allowed
//   'approval'         the action becomes an approval request (spec section 4 "Approval")
//   { limited: rule }  allowed within a constraint, enforced by the module that owns the action
//   undefined          not allowed ("–" in the spec)

export const ROLES = ['owner', 'manager', 'cashier', 'sales_staff', 'logistics', 'accountant'] as const;
export type RoleKey = (typeof ROLES)[number];

export const ROLE_NAMES: Record<RoleKey, { en: string; tet: string }> = {
  owner: { en: 'Owner', tet: 'Na\'in' },
  manager: { en: 'Manager', tet: 'Jerente' },
  cashier: { en: 'Cashier', tet: 'Kaixa' },
  sales_staff: { en: 'Sales Staff', tet: 'Funsionáriu Vendas' },
  logistics: { en: 'Logistics', tet: 'Lojístika' },
  accountant: { en: 'Accountant', tet: 'Kontabilista' },
};

export type Rule = Record<string, unknown>;
export type Cell = 'allow' | 'approval' | { limited: Rule };
export type Effect = 'allow' | 'approval' | 'limited';

const A: Cell = 'allow';
const P: Cell = 'approval';
const L = (rule: Rule): Cell => ({ limited: rule });

type Row = Partial<Record<RoleKey, Cell>>;

export const MATRIX = {
  // ---- Section 4 ----
  'sale.create': { owner: A, manager: A, cashier: A, sales_staff: A },
  'discount.apply': { owner: A, manager: A, cashier: P, sales_staff: P },
  'sale.custom_item': { owner: A, manager: A, cashier: P, sales_staff: P },
  // Spec section 4 "Approval requests" table: voiding a completed sale
  'sale.void': { owner: A, manager: A, cashier: P, sales_staff: P },
  'return.create': { owner: A, manager: A, cashier: P, sales_staff: P },
  'cash.session.open_close': { owner: A, manager: A, cashier: A },
  'cash.session.adjust': { owner: A, manager: A, cashier: P },
  'cash.session.view_history': { owner: A, manager: A, accountant: A },
  'stock.adjust': { owner: A, manager: A, logistics: P },
  'stock.count.submit': { owner: A, manager: A, logistics: A },
  'stock.count.approve': { owner: A, manager: A },
  'transfer.create': { owner: A, manager: A, logistics: A },
  'transfer.receive': { owner: A, manager: A, logistics: A },
  'supplier.manage': { owner: A, manager: A, sales_staff: A, logistics: L({ access: 'view' }), accountant: L({ access: 'view' }) },
  'po.draft': { owner: A, manager: A, sales_staff: A, accountant: A },
  'po.approve': { owner: A, manager: L({ maxUsdCentsSetting: 'po_manager_approval_limit_cents' }) },
  'po.receive': { owner: A, manager: A, logistics: A },
  'order.pick_pack_dispatch': { owner: A, manager: A, logistics: A },
  'delivery.record': { owner: A, manager: A, logistics: A },
  'product.edit': { owner: A, manager: A },
  'product.price.edit': { owner: A },
  'cost.view': { owner: A, manager: A, sales_staff: L({ context: 'purchase_orders' }), accountant: A },
  'cost.edit': { owner: A, accountant: A },
  'customer.view_contact': { owner: A, manager: A, cashier: A, sales_staff: A, logistics: L({ fields: ['delivery_address', 'phone'] }) },
  'customer.export': { owner: A },
  'account.approve': { owner: A, manager: A },
  'credit.manage': { owner: A, accountant: A },
  'pricelist.manage': { owner: A },
  // Special prices for a company or a whole group (business, reseller): Sales Staff propose, a Manager or Owner approves;
  // a Manager's or Owner's own price applies straight away (Han, 30 Nov)
  'price.special.propose': { owner: A, manager: A, sales_staff: P },
  'price.special.approve': { owner: A, manager: A },
  'report.view': {
    owner: A,
    manager: A,
    cashier: L({ scope: ['own_shift'] }),
    sales_staff: L({ scope: ['sales', 'purchasing'] }),
    logistics: L({ scope: ['stock'] }),
    accountant: L({ scope: ['finance'] }),
  },
  'staff.manage': { owner: A, manager: L({ roles: ['cashier', 'sales_staff', 'logistics'] }) },
  'settings.manage': { owner: A },
  // ---- Section 12 additions ----
  'quote.create': { owner: A, manager: A, sales_staff: A },
  'promotion.manage': { owner: A },
  'deposit.change': { owner: A, manager: A, cashier: P, sales_staff: P },
  'customisation.view': { owner: A, manager: A, sales_staff: A, logistics: A },
  'customisation.update_status': { owner: A, manager: A, logistics: A },
  'label.print': { owner: A, manager: A, cashier: A, logistics: A },
  'rts.create': { owner: A, manager: A, logistics: A },
  'supplier.bill_pay': { owner: A, accountant: A },
  'bank.match': { owner: A, accountant: A },
  'credit.release': { owner: A, accountant: A },
  'period.close': { owner: A, accountant: A },
  'data.export': { owner: A, accountant: L({ approvalAboveRowsSetting: 'export_row_limit' }) },
  'device.manage': { owner: A, manager: A },
  // M6, not in the spec's tables (recorded in NOTES.md for Han to confirm): portal orders, tenders, shipments
  'order.manage': { owner: A, manager: A, sales_staff: A },
  'tender.manage': { owner: A, manager: A, sales_staff: A },
  'shipment.manage': { owner: A, manager: A, sales_staff: A, logistics: A },
  // Not in the spec's tables: who raises customer invoices, credit notes and receipts (recorded in NOTES.md for Han to confirm)
  'invoice.create': { owner: A, manager: A, accountant: A },
  // M7, not in the spec's tables (recorded in NOTES.md for Han to confirm): who sends journals to the accounting system.
  // Connecting or disconnecting it is settings.manage (Owner).
  'accounting.sync': { owner: A, accountant: A },
  // Not in the spec's tables: who reads the audit log (recorded in NOTES.md for Han to confirm)
  'audit.view': { owner: A, manager: A },
  // Also not in the spec's tables: everyone can look up products and stock (the till needs it); changes stay controlled
  'product.view': { owner: A, manager: A, cashier: A, sales_staff: A, logistics: A, accountant: A },
  'stock.view': { owner: A, manager: A, cashier: A, sales_staff: A, logistics: A, accountant: A },
  'training_mode.use': { owner: A, manager: A, cashier: A, sales_staff: A, logistics: A },
} satisfies Record<string, Row>;

export type Permission = keyof typeof MATRIX;
export const PERMISSIONS = Object.keys(MATRIX) as Permission[];

/** The matrix cell for one role and permission, or undefined when not allowed. */
export function cell(role: RoleKey, permission: Permission): Cell | undefined {
  return (MATRIX[permission] as Row)[role];
}

export function effectOf(c: Cell): Effect {
  return typeof c === 'string' ? c : 'limited';
}

/** A role's name in the person's language (Tetun unless they chose English). */
export const roleName = (role: string, language?: string | null) => ROLE_NAMES[role as RoleKey]?.[(void language, 'en')] ?? role; // English only (Han, 4 Dec 2026)
