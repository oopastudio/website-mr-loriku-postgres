// Settings the platform knows about, with the brief's A7 defaults (used until Han decides otherwise).
// The seed writes these; the Settings page edits them; modules read them with getSetting().

export type SettingDef =
  | { type: 'number'; label: string; help?: string; default: number; min?: number }
  | { type: 'text'; label: string; help?: string; default: string; options?: string[] }
  | { type: 'list'; label: string; help?: string; default: string[] };

export const SETTINGS = {
  default_language: { type: 'text', label: 'Default website language', default: 'tet', options: ['tet', 'en'] },
  base_currency: { type: 'text', label: 'Base currency', default: 'USD', options: ['USD'] },
  sales_tax_rate_percent: { type: 'number', label: 'Sales tax rate (%)', help: 'Shown on receipts only when above 0.', default: 0, min: 0 },
  tenders: { type: 'list', label: 'Tenders', help: 'Comma separated. Mobile wallets are added as named custom tenders.', default: ['cash', 'bank_transfer', 'store_credit'] },
  exchange_rate_source: { type: 'text', label: 'Exchange rates', help: 'Entered manually by the Accountant from the bank’s rate.', default: 'manual', options: ['manual'] },
  credit_hold_days_overdue: { type: 'number', label: 'Credit hold after (days overdue)', default: 30, min: 1 },
  pickup_slot_minutes: { type: 'number', label: 'Pickup slot length (minutes)', default: 30, min: 5 },
  pickup_slot_capacity: { type: 'number', label: 'Orders per pickup slot', default: 5, min: 1 },
  accounting_export: { type: 'text', label: 'Accounting', default: 'csv_journal', options: ['csv_journal'] },
  label_size_mm: { type: 'text', label: 'Label size (mm)', default: '50x25' },
  po_manager_approval_limit_cents: { type: 'number', label: 'Manager purchase order approval limit (US cents)', help: 'Above this, purchase orders need the Owner. Default $500.', default: 50000, min: 0 },
  export_row_limit: { type: 'number', label: 'Export rows before approval', help: 'Accountant exports above this many rows need approval.', default: 5000, min: 1 },
  till_idle_lock_seconds: { type: 'number', label: 'Till locks after idle (seconds)', default: 120, min: 30 },
  cash_discrepancy_threshold_cents: { type: 'number', label: 'Cash discrepancy that needs a note (US cents)', default: 500, min: 0 },
} satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
