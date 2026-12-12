import type { SettingKey } from '@/lib/settings/defaults';

// Settings laid out like Shopify's (Han, 9 Dec 2026): a list of setting pages on the left, one page open at a time,
// and on each page the fields grouped in cards. A setting left out of every card still shows, under General.
export type SettingsCard = { title: string; help?: string; keys: SettingKey[]; link?: { href: string; label: string } };
export type SettingsSection = { id: string; title: string; icon: SettingsIcon; help: string; cards: SettingsCard[] };
export type SettingsIcon = 'store' | 'till' | 'approvals' | 'orders' | 'purchasing' | 'finance' | 'documents' | 'locations' | 'currencies' | 'delivery' | 'warehouse';

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: 'general', title: 'General', icon: 'store', help: 'Currency and the shop day.', cards: [
    { title: 'Store defaults', help: 'Used across the back office, the till and the website.', keys: ['base_currency', 'exchange_rate_source'] },
    { title: 'Shop hours', help: 'Dili time.', keys: ['business_hours', 'end_of_day_hour'] },
  ] },
  { id: 'till', title: 'Till and receipts', icon: 'till', help: 'Payments, tax and what prints at the counter.', cards: [
    { title: 'Payments and tax', keys: ['tenders', 'sales_tax_rate_percent', 'cash_discrepancy_threshold_cents'] },
    { title: 'Till devices', keys: ['till_idle_lock_seconds', 'offline_limit_hours'] },
    { title: 'Receipts and labels', keys: ['receipt_width_mm', 'label_size_mm', 'receipt_footer'] },
  ] },
  { id: 'approvals', title: 'Approvals and alerts', icon: 'approvals', help: 'What needs a manager or the Owner, and when you are told.', cards: [
    { title: 'Approval limits', keys: ['discount_free_limit_percent', 'po_manager_approval_limit_cents', 'export_row_limit'] },
    { title: 'Alerts', keys: ['approval_escalation_minutes', 'exception_discount_percent', 'shipment_overdue_days', 'document_expiry_warning_days'] },
  ] },
  { id: 'orders', title: 'Website orders', icon: 'orders', help: 'Checkout, pickup, returns and quotes.', cards: [
    { title: 'Checkout', keys: ['bank_transfer_details', 'portal_location_code', 'low_stock_threshold'] },
    { title: 'Pickup', keys: ['pickup_slot_minutes', 'pickup_slot_capacity', 'pickup_hold_days'], link: { href: '/staff/settings/fulfilment', label: 'Pickup times, delivery zones and deposits' } },
    { title: 'Returns and quotes', keys: ['return_window_days', 'quote_valid_days'] },
  ] },
  { id: 'purchasing', title: 'Purchasing and stock', icon: 'purchasing', help: 'Reorder suggestions, supplier bills and job costs.', cards: [
    { title: 'Reorder suggestions', keys: ['reorder_lookback_days', 'reorder_safety_days', 'reorder_cover_days'] },
    { title: 'Supplier bills', keys: ['three_way_price_tolerance_percent', 'landed_cost_window_days'] },
    { title: 'Customisation costs', keys: ['machine_hourly_rate_cents'] },
    { title: 'Branditall warehouse (WMS)', help: 'The warehouse needs a product category for every item linked to it.', keys: ['wms_category_map'], link: { href: '/staff/settings/wms', label: 'Items stocked at the warehouse' } },
  ] },
  { id: 'finance', title: 'Accounting and credit', icon: 'finance', help: 'Exports, account codes, bank statements and customer credit.', cards: [
    { title: 'Accounting export', keys: ['accounting_export', 'chart_of_accounts', 'bank_accounts'] },
    { title: 'Customer credit', keys: ['credit_hold_days_overdue', 'credit_hold_release_days'] },
  ] },
  { id: 'documents', title: 'PDFs and invoices', icon: 'documents', help: 'Printed on quotes, invoices and purchase orders.', cards: [
    { title: 'Business details', keys: ['document_business_name', 'document_tax_number', 'document_address', 'document_contact'] },
    { title: 'Bank details on invoices', keys: ['document_bank_name', 'document_bank_account_name', 'document_bank_account_no', 'document_bank_iban', 'document_bank_swift', 'document_bank_address', 'document_bank_fees'] },
  ] },
];

/** Pages in the settings list that aren't setting forms. */
export const SETTINGS_PAGES: { id: string; href: string; title: string; icon: SettingsIcon }[] = [
  { id: 'locations', href: '/staff/settings/locations', title: 'Locations', icon: 'locations' },
  { id: 'currencies', href: '/staff/settings/currencies', title: 'Currencies', icon: 'currencies' },
  { id: 'fulfilment', href: '/staff/settings/fulfilment', title: 'Pickup and delivery', icon: 'delivery' },
  { id: 'wms', href: '/staff/settings/wms', title: 'Warehouse (WMS)', icon: 'warehouse' },
];

/** Shorter labels inside a card whose title already says the rest ("PDFs: address" under Business details). */
export const SHORT_LABELS: Partial<Record<SettingKey, string>> = {
  document_business_name: 'Business name', document_address: 'Address', document_contact: 'Phone, email and website', document_tax_number: 'Tax ID',
  document_bank_account_name: 'Account name', document_bank_account_no: 'Account number', document_bank_iban: 'IBAN', document_bank_swift: 'SWIFT code',
  document_bank_name: 'Bank', document_bank_address: 'Bank address', document_bank_fees: 'Bank charges line',
  reorder_lookback_days: 'Sales looked at (days)', reorder_safety_days: 'Safety stock (days of sales)', reorder_cover_days: 'Order enough for (days)',
  chart_of_accounts: 'Account codes',
};

/** Plain names for the stored codes in the setting dropdowns. */
export const OPTION_LABELS: Record<string, string> = { manual: 'Entered manually', csv_journal: 'CSV journal', '58': '58 mm', '80': '80 mm' };
