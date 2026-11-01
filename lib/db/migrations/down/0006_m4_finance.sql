-- Down for 0006: period lock triggers, finance tables
DROP TRIGGER IF EXISTS "orders_period_lock" ON "orders";
DROP TRIGGER IF EXISTS "payments_period_lock" ON "payments";
DROP TRIGGER IF EXISTS "cash_movements_period_lock" ON "cash_movements";
DROP TRIGGER IF EXISTS "cash_sessions_period_lock" ON "cash_sessions";
DROP TRIGGER IF EXISTS "ledger_entries_period_lock" ON "ledger_entries";
DROP FUNCTION IF EXISTS enforce_period_lock(), period_is_closed(bigint, timestamptz);
DROP TABLE IF EXISTS "daily_runs", "period_locks", "bank_lines", "bank_imports";
