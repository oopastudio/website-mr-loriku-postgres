-- Removes grants nothing uses since WhatsApp went (inbox.view_all, inbox.reply), and the Logistics report
-- scope "deliveries", which matched no report (deliveries are on the Delivery dockets page). Data only.
DELETE FROM "role_permissions" WHERE "permission" IN ('inbox.view_all', 'inbox.reply');--> statement-breakpoint
UPDATE "role_permissions" rp SET "rule" = (rp."rule" - 'scope') || jsonb_build_object('scope', COALESCE((SELECT jsonb_agg(s) FROM jsonb_array_elements_text(rp."rule"->'scope') s WHERE s <> 'deliveries'), '[]'::jsonb))
  FROM "roles" r WHERE r."id" = rp."role_id" AND r."key" = 'logistics' AND rp."permission" = 'report.view' AND rp."rule" ? 'scope';
