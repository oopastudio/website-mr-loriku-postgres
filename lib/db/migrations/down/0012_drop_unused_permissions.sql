-- Down for 0012: gives the inbox grants back to the Owner and Manager (and inbox.reply to Sales Staff), and the
-- "deliveries" report scope back to Logistics.
INSERT INTO "role_permissions" ("organisation_id", "role_id", "permission", "effect", "rule")
  SELECT r."organisation_id", r."id", p.permission, 'allow', NULL FROM "roles" r
  JOIN (VALUES ('owner', 'inbox.view_all'), ('manager', 'inbox.view_all'), ('owner', 'inbox.reply'), ('manager', 'inbox.reply'), ('sales_staff', 'inbox.reply')) AS p(role, permission) ON p.role = r."key"
  ON CONFLICT DO NOTHING;
UPDATE "role_permissions" rp SET "rule" = jsonb_set(rp."rule", '{scope}', (rp."rule"->'scope') || '["deliveries"]'::jsonb)
  FROM "roles" r WHERE r."id" = rp."role_id" AND r."key" = 'logistics' AND rp."permission" = 'report.view' AND rp."rule" ? 'scope' AND NOT (rp."rule"->'scope') ? 'deliveries';
