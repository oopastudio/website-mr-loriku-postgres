-- WhatsApp is removed and customer messages go by email. Drops the inbox tables (conversations, messages and
-- the webhook events log only it used). Individuals now sign in with a code sent to their email, so one-time
-- codes are keyed by email (open codes are dropped). The WhatsApp opt-in is replaced by an email opt-in that
-- starts off for everyone (consent to one channel isn't consent to another; the consent records stay as they
-- are). Quotes get an email for their link. Unsent WhatsApp messages are marked dead, and the staff-placed
-- order channel is renamed from 'whatsapp' to 'staff'.
DROP TABLE "messages";--> statement-breakpoint
DROP TABLE "conversations";--> statement-breakpoint
DROP TABLE "webhook_events";--> statement-breakpoint
ALTER TABLE "customer_accounts" DROP COLUMN "whatsapp_opt_in";--> statement-breakpoint
ALTER TABLE "customer_accounts" ADD COLUMN "email_opt_in" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DELETE FROM "otp_codes";--> statement-breakpoint
DROP INDEX "otp_codes_phone_idx";--> statement-breakpoint
ALTER TABLE "otp_codes" RENAME COLUMN "phone" TO "email";--> statement-breakpoint
ALTER TABLE "otp_codes" ALTER COLUMN "email" TYPE varchar(200);--> statement-breakpoint
CREATE INDEX "otp_codes_email_idx" ON "otp_codes" USING btree ("organisation_id","email","created_at");--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "customer_email" varchar(200);--> statement-breakpoint
UPDATE "outbox" SET "status" = 'dead', "last_error" = 'WhatsApp removed' WHERE "topic" = 'whatsapp.send' AND "status" IN ('pending', 'processing');--> statement-breakpoint
UPDATE "orders" SET "channel" = 'staff' WHERE "channel" = 'whatsapp';--> statement-breakpoint
UPDATE "promotions" SET "channels" = (SELECT jsonb_agg(CASE WHEN c = 'whatsapp' THEN 'staff' ELSE c END) FROM jsonb_array_elements_text("channels") c) WHERE "channels" ? 'whatsapp';
