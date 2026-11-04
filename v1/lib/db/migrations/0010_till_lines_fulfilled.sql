-- Till sales are handed over at the counter, but their lines were saved with fulfilled = 0, so nothing on
-- them could be returned. Mark every till line as handed over. Data only; no schema change.
UPDATE "order_lines" ol SET "fulfilled" = ol."quantity"
FROM "orders" o
WHERE o."id" = ol."order_id" AND o."channel" = 'till' AND ol."fulfilled" = 0;
