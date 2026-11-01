-- Down for 0005: drop the M3 tables and the staff PIN lookup columns
DROP TABLE IF EXISTS "notifications", "approval_requests", "payments", "order_lines", "orders", "cash_movements", "cash_sessions", "tills";
ALTER TABLE "staff" DROP CONSTRAINT IF EXISTS "staff_org_pin_unique";
ALTER TABLE "staff" DROP COLUMN IF EXISTS "pin_lookup", DROP COLUMN IF EXISTS "pin_offline";
