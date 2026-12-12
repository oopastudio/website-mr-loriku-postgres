// Settings the platform knows about, with the brief's A7 defaults (used until Han decides otherwise).
// The seed writes these; the Settings page edits them; modules read them with getSetting().

export type SettingDef =
  // Numbers are whole unless `decimal`; the Settings page and the server keep them within min and max (29 Nov test, R2-M9)
  // `money`: stored in US cents, typed and shown in dollars; the action converts (QA loop 2026-12-03, B4-13)
  | { type: 'number'; label: string; help?: string; default: number; min?: number; max?: number; decimal?: boolean; money?: boolean }
  | { type: 'text'; label: string; help?: string; default: string; options?: string[]; pattern?: string; patternHelp?: string }
  | { type: 'list'; label: string; help?: string; default: string[] };

export const SETTINGS = {
  base_currency: { type: 'text', label: 'Base currency', default: 'USD', options: ['USD'] },
  sales_tax_rate_percent: { type: 'number', label: 'Sales tax rate (%)', help: 'Shown on receipts only when above 0.', default: 0, min: 0, max: 100, decimal: true },
  tenders: { type: 'list', label: 'Payment methods', help: 'Comma separated. Mobile wallets are added as named payment methods.', default: ['cash', 'bank_transfer', 'store_credit'] },
  exchange_rate_source: { type: 'text', label: 'Exchange rates', help: 'Entered manually by the Accountant from the bank’s rate.', default: 'manual', options: ['manual'] },
  credit_hold_days_overdue: { type: 'number', label: 'Credit hold after (days overdue)', default: 30, min: 1, max: 365 },
  pickup_slot_minutes: { type: 'number', label: 'Pickup slot length (minutes)', default: 30, min: 5, max: 240 },
  pickup_slot_capacity: { type: 'number', label: 'Orders per pickup slot', default: 5, min: 1, max: 500 },
  accounting_export: { type: 'text', label: 'Accounting', default: 'csv_journal', options: ['csv_journal'] },
  label_size_mm: { type: 'text', label: 'Label size (mm)', default: '50x25' },
  po_manager_approval_limit_cents: { type: 'number', label: 'Manager purchase order approval limit ($)', help: 'Above this, purchase orders need the Owner. Default $500.', default: 50000, min: 0, max: 100000000, money: true },
  export_row_limit: { type: 'number', label: 'Export rows before approval', help: 'Accountant exports above this many rows need approval.', default: 5000, min: 1, max: 1000000 },
  till_idle_lock_seconds: { type: 'number', label: 'Till locks after idle (seconds)', default: 120, min: 30, max: 3600 },
  end_of_day_hour: { type: 'number', label: 'Send the end-of-day summary at (hour, Dili time)', default: 21, min: 0, max: 23 },
  bank_accounts: { type: 'list', label: 'Bank accounts for statements', help: 'Comma separated.', default: ['BNCTL', 'Mandiri'] },
  approval_escalation_minutes: { type: 'number', label: 'Alert the Owner when a request waits (minutes)', default: 10, min: 1, max: 1440 },
  offline_limit_hours: { type: 'number', label: 'Till may trade offline for (hours)', help: 'After this the till must reconnect before selling.', default: 24, min: 1, max: 168 },
  discount_free_limit_percent: { type: 'number', label: 'Discount staff can give without approval (%)', help: 'For roles whose discounts need approval (Cashier, Sales Staff). 0 = every discount needs approval.', default: 0, min: 0, max: 50, decimal: true },
  receipt_width_mm: { type: 'text', label: 'Receipt printer width (mm)', default: '80', options: ['58', '80'] },
  receipt_footer: { type: 'text', label: 'Receipt footer', default: 'Obrigadu! Thank you for shopping at Mr. Loriku.' },
  cash_discrepancy_threshold_cents: { type: 'number', label: 'Cash discrepancy that needs a note ($)', default: 500, min: 0, max: 100000, money: true },
  three_way_price_tolerance_percent: { type: 'number', label: 'Bill price difference allowed before it is flagged (%)', help: 'Three-way match: billed unit price against the purchase order.', default: 1, min: 0, max: 50, decimal: true },
  landed_cost_window_days: { type: 'number', label: 'Freight, duty and fees can be added after receipt for (days)', default: 60, min: 1, max: 365 },
  exception_discount_percent: { type: 'number', label: 'Daily alert: staff discounts above (% of their sales)', default: 10, min: 0, max: 100, decimal: true },
  business_hours: { type: 'text', label: 'Opening hours for after-hours alerts (HH-HH, Dili time)', default: '07-20', pattern: '^([01][0-9]|2[0-3])-([01][0-9]|2[0-4])$', patternHelp: 'two hours like 07-20, opening before closing' },
  credit_hold_release_days: { type: 'number', label: 'A released credit hold lasts (days)', default: 7, min: 1, max: 90 },
  chart_of_accounts: { type: 'list', label: 'Accounting export: account codes', help: 'Comma separated role=code pairs used by the CSV journal.', default: ['sales=4000', 'tax=2200', 'cash=1000', 'bank=1010', 'wallet=1020', 'store_credit=2300', 'receivables=1100', 'inventory=1200', 'grni=2050', 'payables=2000', 'cogs=5000', 'fx=7900', 'cash_over_short=6900', 'in_transit=1310', 'transit_loss=5900'] },
  // Branditall warehouse (WMS): which WMS product category each of our categories goes under when an item is linked
  wms_category_map: { type: 'list', label: 'Warehouse (WMS): category codes', help: 'Comma separated category=WMS code pairs, e.g. APP-TOP=APP. The longest matching category path wins; * is used for everything else.', default: [] },
  // M6: portal, orders and fulfilment
  portal_location_code: { type: 'text', label: 'Website orders are packed at (location code)', help: 'Empty = the first shop.', default: '' },
  return_window_days: { type: 'number', label: 'Returns accepted within (days)', help: 'Customised items can be returned only when faulty.', default: 14, min: 0, max: 365 },
  low_stock_threshold: { type: 'number', label: 'Show "low stock" on the website at or below', default: 3, min: 0, max: 1000 },
  quote_valid_days: { type: 'number', label: 'Quotes are valid for (days)', default: 14, min: 1, max: 365 },
  pickup_hold_days: { type: 'number', label: 'Ready orders are held for pickup (days)', default: 7, min: 1, max: 90 },
  machine_hourly_rate_cents: { type: 'number', label: 'Embroidery and print machine cost per hour ($)', help: 'Used for the job cost of customisation.', default: 1500, min: 0, max: 1000000, money: true },
  shipment_overdue_days: { type: 'number', label: 'Alert when a shipment is late by (days)', default: 3, min: 1, max: 90 },
  document_expiry_warning_days: { type: 'number', label: 'Warn before a company document expires (days)', default: 30, min: 1, max: 365 },
  bank_transfer_details: { type: 'text', label: 'Bank transfer details shown at checkout', default: 'BNCTL, Mr. Loriku Unipessoal Lda. Put your order number in the reference.' },
  // M7: reorder suggestions and accounting connectors
  reorder_lookback_days: { type: 'number', label: 'Reorder suggestions: sales looked at (days)', default: 90, min: 14, max: 730 },
  reorder_safety_days: { type: 'number', label: 'Reorder suggestions: safety stock (days of sales)', help: 'Added to the supplier lead time for the reorder point.', default: 7, min: 0, max: 365 },
  reorder_cover_days: { type: 'number', label: 'Reorder suggestions: order enough for (days)', help: 'The maximum is the reorder point plus this many days of sales.', default: 30, min: 1, max: 365 },
  // PDFs of purchase orders, quotes, pro forma invoices and invoices
  document_business_name: { type: 'text', label: 'PDFs: business name', default: 'Mr. Loriku Unipessoal Lda.' },
  document_address: { type: 'text', label: 'PDFs: address', help: 'Separate lines with a semicolon.', default: 'Rua de Fatumeta; Branditall Complex, Block F, Surik-Mas, Hudi Laran; Díli; Timor-Leste' },
  document_contact: { type: 'text', label: 'PDFs: phone, email and website', help: 'Separate them with a comma.', default: '3310210 / +670 78370671, info@branditall.online, www.mrloriku.com' },
  document_tax_number: { type: 'text', label: 'PDFs: tax ID', default: '1312436' },
  document_bank_account_name: { type: 'text', label: 'Invoices: bank account name', default: 'Branditall Lda.' },
  document_bank_account_no: { type: 'text', label: 'Invoices: bank account number', default: '02100125227181' },
  document_bank_iban: { type: 'text', label: 'Invoices: IBAN', default: 'TL380040210012522718159' },
  document_bank_swift: { type: 'text', label: 'Invoices: SWIFT code', default: 'BNCTTLDD' },
  document_bank_name: { type: 'text', label: 'Invoices: bank', default: 'Banco Nacional de Comércio de Timor-Leste (BNCTL)' },
  document_bank_address: { type: 'text', label: 'Invoices: bank address', default: 'Av. Presidente Nicolau Lobato, Mandarin, Dili, Timor-Leste' },
  document_bank_fees: { type: 'text', label: 'Invoices: bank charges line', default: 'Bank charges: please add $5 for TT local transfers and $20 for TT international transfers.' },
} satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
