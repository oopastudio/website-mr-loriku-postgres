-- Pre-production test 13 Dec 2026: contact_messages and newsletter_signups (findings 1, 15) and nine indexes (findings 9, 27).
-- Down path (this build keeps no down files; restore the backup taken before migrating, or run by hand):
--   DROP TABLE IF EXISTS "contact_messages"; DROP TABLE IF EXISTS "newsletter_signups";
--   DROP INDEX IF EXISTS "audit_events_action_idx", "stock_counts_status_idx", "orders_company_idx", "notifications_recipient_id_idx",
--     "notifications_ref_idx", "credit_notes_company_idx", "customer_payments_company_idx", "invoices_order_idx";
CREATE TABLE "contact_messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(150),
	"email" varchar(200) NOT NULL,
	"phone" varchar(40),
	"body" text NOT NULL,
	"fields" jsonb,
	"ip" varchar(64),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "newsletter_signups" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"email" varchar(200) NOT NULL,
	"tags" varchar(500) DEFAULT '' NOT NULL,
	"source" varchar(40),
	"consent_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ip" varchar(64),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "newsletter_signups_email_unique" UNIQUE("organisation_id","email")
);
--> statement-breakpoint
CREATE INDEX "contact_messages_org_created_idx" ON "contact_messages" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_action_idx" ON "audit_events" USING btree ("action");--> statement-breakpoint
CREATE INDEX "stock_counts_status_idx" ON "stock_counts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "orders_company_idx" ON "orders" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_id_idx" ON "notifications" USING btree ("recipient_staff_id","id");--> statement-breakpoint
CREATE INDEX "notifications_ref_idx" ON "notifications" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "credit_notes_company_idx" ON "credit_notes" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "customer_payments_company_idx" ON "customer_payments" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "invoices_order_idx" ON "invoices" USING btree ("order_id");