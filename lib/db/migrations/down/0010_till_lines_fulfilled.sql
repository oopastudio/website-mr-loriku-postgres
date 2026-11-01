-- Down for 0010: before it, till lines always had fulfilled = 0. Returns taken against till sales after 0010
-- keep their own records; run this only together with reverting the till change in modules/sales/service.ts.
UPDATE "order_lines" ol SET "fulfilled" = 0
FROM "orders" o
WHERE o."id" = ol."order_id" AND o."channel" = 'till' AND ol."returned" = 0;
