-- Down for 0011: recreates the empty inbox tables (what they held is gone; restore from the backup taken
-- before 0011 if it's needed), restores the WhatsApp opt-in from the consent records, keys one-time codes by
-- phone again (open codes are dropped), and moves unsent messages and the order channel back.
CREATE TABLE "conversations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"channel" varchar(12) DEFAULT 'whatsapp' NOT NULL,
	"phone" varchar(30) NOT NULL,
	"name" varchar(200),
	"account_id" bigint,
	"assigned_to" bigint,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unread" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "conversations_phone_unique" UNIQUE("organisation_id","channel","phone")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"conversation_id" bigint NOT NULL,
	"direction" varchar(8) NOT NULL,
	"body" text,
	"template" varchar(60),
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider_id" varchar(120),
	"status" varchar(12) DEFAULT 'received' NOT NULL,
	"staff_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_provider_unique" UNIQUE("organisation_id","provider_id")
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"provider" varchar(20) NOT NULL,
	"event_id" varchar(200) NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "webhook_events_unique" UNIQUE("organisation_id","provider","event_id")
);--> statement-breakpoint
CREATE INDEX "conversations_assigned_idx" ON "conversations" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX "messages_conversation_idx" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "conversations_org_scope" ON "conversations" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "messages_org_scope" ON "messages" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "webhook_events_org_scope" ON "webhook_events" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);--> statement-breakpoint
ALTER TABLE "customer_accounts" ADD COLUMN "whatsapp_opt_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "customer_accounts" a SET "whatsapp_opt_in" = c."granted" FROM (SELECT DISTINCT ON ("account_id") "account_id", "granted" FROM "consents" WHERE "kind" = 'whatsapp' AND "account_id" IS NOT NULL ORDER BY "account_id", "id" DESC) c WHERE c."account_id" = a."id";--> statement-breakpoint
ALTER TABLE "customer_accounts" DROP COLUMN "email_opt_in";--> statement-breakpoint
DELETE FROM "otp_codes";--> statement-breakpoint
DROP INDEX "otp_codes_email_idx";--> statement-breakpoint
ALTER TABLE "otp_codes" ALTER COLUMN "email" TYPE varchar(30);--> statement-breakpoint
ALTER TABLE "otp_codes" RENAME COLUMN "email" TO "phone";--> statement-breakpoint
CREATE INDEX "otp_codes_phone_idx" ON "otp_codes" USING btree ("organisation_id","phone","created_at");--> statement-breakpoint
ALTER TABLE "quotes" DROP COLUMN "customer_email";--> statement-breakpoint
UPDATE "outbox" SET "status" = 'pending', "last_error" = NULL WHERE "topic" = 'whatsapp.send' AND "last_error" = 'WhatsApp removed';--> statement-breakpoint
UPDATE "orders" SET "channel" = 'whatsapp' WHERE "channel" = 'staff';--> statement-breakpoint
UPDATE "promotions" SET "channels" = (SELECT jsonb_agg(CASE WHEN c = 'staff' THEN 'whatsapp' ELSE c END) FROM jsonb_array_elements_text("channels") c) WHERE "channels" ? 'staff';
