-- Down for 0004: drop the M2 tables, functions and columns
DROP TABLE IF EXISTS "stock_count_lines", "stock_counts", "ledger_entries", "lot_levels", "lots", "stock_levels", "stock_items",
  "product_attribute_values", "category_attributes", "attribute_definitions", "categories";
DROP FUNCTION IF EXISTS stock_levels_match_ledger(), lot_levels_match_ledger(), ledger_balance(bigint, bigint, text),
  lot_ledger_balance(bigint, bigint, text), ledger_entries_running_balance(), ledger_entries_append_only();
ALTER TABLE "variants" DROP COLUMN IF EXISTS "price_cents", DROP COLUMN IF EXISTS "compare_at_cents", DROP COLUMN IF EXISTS "barcode";
ALTER TABLE "products" DROP COLUMN IF EXISTS "category_id", DROP COLUMN IF EXISTS "title_tet";
ALTER TABLE "collections" DROP COLUMN IF EXISTS "kind", DROP COLUMN IF EXISTS "rules";
