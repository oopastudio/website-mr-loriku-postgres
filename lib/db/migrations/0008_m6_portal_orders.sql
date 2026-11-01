CREATE TABLE "company_addresses" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint,
	"account_id" bigint,
	"label" varchar(100) NOT NULL,
	"address" text NOT NULL,
	"area" varchar(100),
	"contact_name" varchar(200),
	"contact_phone" varchar(30),
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_users" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"role" varchar(12) DEFAULT 'buyer' NOT NULL,
	"approval_limit_cents" integer,
	"address_ids" jsonb,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_users_unique" UNIQUE("organisation_id","company_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "consents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint,
	"phone" varchar(30),
	"visitor_id" varchar(64),
	"kind" varchar(20) NOT NULL,
	"granted" boolean NOT NULL,
	"source" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"type" varchar(12) DEFAULT 'individual' NOT NULL,
	"name" varchar(200) NOT NULL,
	"phone" varchar(30),
	"email" varchar(200),
	"password_hash" text,
	"totp_secret" text,
	"language" varchar(3) DEFAULT 'tet' NOT NULL,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"school_id" bigint,
	"whatsapp_opt_in" boolean DEFAULT false NOT NULL,
	"store_credit_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sign_in_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "customer_accounts_code_unique" UNIQUE("organisation_id","code"),
	CONSTRAINT "customer_accounts_phone_unique" UNIQUE("organisation_id","phone"),
	CONSTRAINT "customer_accounts_email_unique" UNIQUE("organisation_id","email")
);
--> statement-breakpoint
CREATE TABLE "customer_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"ip" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "customer_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "otp_codes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"phone" varchar(30) NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"purpose" varchar(12) DEFAULT 'sign_in' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"ip" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_list_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"price_list_id" bigint NOT NULL,
	"variant_id" bigint NOT NULL,
	"min_qty" integer DEFAULT 1 NOT NULL,
	"price_cents" integer NOT NULL,
	CONSTRAINT "price_list_items_unique" UNIQUE("organisation_id","price_list_id","variant_id","min_qty")
);
--> statement-breakpoint
CREATE TABLE "price_lists" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(100) NOT NULL,
	"kind" varchar(12) DEFAULT 'company' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "school_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint NOT NULL,
	"variant_id" bigint NOT NULL,
	"price_cents" integer NOT NULL,
	"name_max_chars" integer,
	"service" varchar(20),
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "school_items_unique" UNIQUE("organisation_id","company_id","variant_id")
);
--> statement-breakpoint
CREATE TABLE "customisation_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"service" varchar(20) NOT NULL,
	"status" varchar(20) DEFAULT 'awaiting_artwork' NOT NULL,
	"artwork" text,
	"placement" varchar(100),
	"colours" varchar(200),
	"stitch_count" integer,
	"proof" text,
	"proof_token" varchar(64),
	"proof_decision" varchar(10),
	"proof_decided_at" timestamp with time zone,
	"proof_note" text,
	"machine" varchar(40),
	"operator_id" bigint,
	"scheduled_on" date,
	"due_on" date,
	"machine_minutes" integer DEFAULT 0 NOT NULL,
	"materials_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "jobs_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "delivery_dockets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"company_id" bigint,
	"address_id" bigint,
	"delivery_address" text,
	"client_po" varchar(60),
	"tender_id" bigint,
	"status" varchar(30) DEFAULT 'draft' NOT NULL,
	"packages" integer DEFAULT 1 NOT NULL,
	"created_by" bigint NOT NULL,
	"dispatched_by" bigint,
	"vehicle" varchar(60),
	"dispatched_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"recorded_by" bigint,
	"received_by_name" varchar(200),
	"signature" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"condition" varchar(12),
	"notes" text,
	"client_id" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dockets_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "delivery_zones" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(100) NOT NULL,
	"areas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"free_from_cents" integer,
	"days" jsonb DEFAULT '[1,2,3,4,5,6]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deposit_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"account_type" varchar(12) DEFAULT 'any' NOT NULL,
	"min_cents" integer DEFAULT 0 NOT NULL,
	"max_cents" integer,
	"kind" varchar(8) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "docket_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"docket_id" bigint NOT NULL,
	"order_line_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exception_type" varchar(10),
	"exception_quantity" integer DEFAULT 0 NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "pickup_slots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"booked" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pickup_slots_unique" UNIQUE("organisation_id","location_id","starts_at")
);
--> statement-breakpoint
CREATE TABLE "promotion_redemptions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"promotion_id" bigint NOT NULL,
	"order_id" bigint NOT NULL,
	"account_id" bigint,
	"phone" varchar(30),
	"discount_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_redemptions_unique" UNIQUE("organisation_id","promotion_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(120) NOT NULL,
	"code" varchar(40),
	"kind" varchar(12) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"buy_qty" integer,
	"get_qty" integer,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"min_spend_cents" integer DEFAULT 0 NOT NULL,
	"usage_limit" integer,
	"per_customer_limit" integer,
	"stackable" boolean DEFAULT false NOT NULL,
	"channels" jsonb DEFAULT '["till","portal"]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotions_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"quote_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"variant_id" bigint,
	"title" varchar(500) NOT NULL,
	"sku" varchar(255),
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"service" varchar(20),
	"note" text
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"company_id" bigint,
	"account_id" bigint,
	"customer_name" varchar(200),
	"customer_phone" varchar(30),
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"valid_until" date NOT NULL,
	"terms_days" integer,
	"subtotal_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"deposit_due_cents" integer DEFAULT 0 NOT NULL,
	"note" text,
	"access_token" varchar(64) NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"order_id" bigint,
	CONSTRAINT "quotes_number_version_unique" UNIQUE("organisation_id","number","version")
);
--> statement-breakpoint
CREATE TABLE "return_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"return_id" bigint NOT NULL,
	"order_line_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"reason" varchar(16) NOT NULL,
	"disposition" varchar(10),
	"lot_id" bigint,
	"refund_cents" integer DEFAULT 0 NOT NULL,
	"rts_id" bigint
);
--> statement-breakpoint
CREATE TABLE "returns" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'requested' NOT NULL,
	"source" varchar(12) NOT NULL,
	"refund_to" varchar(16) DEFAULT 'original' NOT NULL,
	"refund_cents" integer DEFAULT 0 NOT NULL,
	"exchange_order_id" bigint,
	"approval_id" bigint,
	"docket_id" bigint,
	"note" text,
	"requested_by" bigint,
	"account_id" bigint,
	"decided_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "returns_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "store_credit_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"amount_cents" integer NOT NULL,
	"reason" varchar(20) NOT NULL,
	"ref_type" varchar(20),
	"ref_id" varchar(40),
	"staff_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_documents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(200) NOT NULL,
	"file" text,
	"expires_on" date,
	"warned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_milestones" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"tender_id" bigint NOT NULL,
	"kind" varchar(10) NOT NULL,
	"description" varchar(300) NOT NULL,
	"due_on" date NOT NULL,
	"amount_cents" bigint,
	"docket_id" bigint,
	"invoice_id" bigint,
	"done_on" date
);
--> statement-breakpoint
CREATE TABLE "shipment_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"shipment_id" bigint NOT NULL,
	"po_line_id" bigint,
	"variant_id" bigint,
	"description" varchar(300),
	"quantity" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"tender_id" bigint,
	"po_id" bigint,
	"supplier_id" bigint,
	"origin" varchar(2),
	"method" varchar(8) DEFAULT 'sea' NOT NULL,
	"carrier" varchar(100),
	"reference" varchar(100),
	"container" varchar(40),
	"status" varchar(20) DEFAULT 'ordered' NOT NULL,
	"eta" date,
	"dates" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"delay_note" text,
	"overdue_notified_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "tender_documents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"tender_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"name" varchar(200) NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"status" varchar(12) DEFAULT 'missing' NOT NULL,
	"responsible_id" bigint,
	"file" text,
	"library_document_id" bigint,
	"submitted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tenders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"reference" varchar(100) NOT NULL,
	"title" varchar(300) NOT NULL,
	"issuer_id" bigint,
	"type" varchar(10) DEFAULT 'tender' NOT NULL,
	"sales_officer_id" bigint NOT NULL,
	"backup_id" bigint,
	"deadline" timestamp with time zone NOT NULL,
	"value_cents" bigint DEFAULT 0 NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"result_notes" text,
	"bid_security_cents" integer,
	"bid_security_returned_on" date,
	"guarantee_expires_on" date,
	"reminders_sent" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenders_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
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
);
--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "staff_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "staff_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "committed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "fulfilled" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "backordered" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "special" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "po_line_id" bigint;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "names" jsonb;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "service" varchar(20);--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "job_id" bigint;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "returned" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "customer_email" varchar(200);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "account_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "company_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "address_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "client_po" varchar(60);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "quote_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tender_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "approval" varchar(16) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_method" varchar(20);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "fulfilment" varchar(10) DEFAULT 'pickup' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_slot_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_code" varchar(16);--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_zone_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_address" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deposit_due_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "deposit_rule_id" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "promotion_codes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "language" varchar(3);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "kind" varchar(10) DEFAULT 'payment' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "price_list_id" bigint;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "show_prices_on_dockets" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "invoice_per" varchar(8) DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "join_code" varchar(20);--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "language" varchar(3) DEFAULT 'tet' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "expected_volume" varchar(100);--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "docket_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "company_addresses_company_idx" ON "company_addresses" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "company_addresses_account_idx" ON "company_addresses" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "consents_account_idx" ON "consents" USING btree ("account_id","kind");--> statement-breakpoint
CREATE INDEX "customer_sessions_account_idx" ON "customer_sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "otp_codes_phone_idx" ON "otp_codes" USING btree ("organisation_id","phone","created_at");--> statement-breakpoint
CREATE INDEX "jobs_order_idx" ON "customisation_jobs" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "jobs_schedule_idx" ON "customisation_jobs" USING btree ("scheduled_on");--> statement-breakpoint
CREATE INDEX "dockets_order_idx" ON "delivery_dockets" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "docket_lines_docket_idx" ON "docket_lines" USING btree ("docket_id");--> statement-breakpoint
CREATE INDEX "promotion_redemptions_account_idx" ON "promotion_redemptions" USING btree ("promotion_id","account_id");--> statement-breakpoint
CREATE INDEX "quote_lines_quote_idx" ON "quote_lines" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quotes_company_idx" ON "quotes" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "return_lines_return_idx" ON "return_lines" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "returns_order_idx" ON "returns" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "store_credit_account_idx" ON "store_credit_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "contract_milestones_tender_idx" ON "contract_milestones" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "shipments_tender_idx" ON "shipments" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "tender_documents_tender_idx" ON "tender_documents" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "tenders_deadline_idx" ON "tenders" USING btree ("deadline");--> statement-breakpoint
CREATE INDEX "conversations_assigned_idx" ON "conversations" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX "messages_conversation_idx" ON "messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
ALTER TABLE "company_addresses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "company_addresses_org_scope" ON "company_addresses" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "company_users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "company_users_org_scope" ON "company_users" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "consents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "consents_org_scope" ON "consents" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "customer_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customer_accounts_org_scope" ON "customer_accounts" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "customer_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customer_sessions_org_scope" ON "customer_sessions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "otp_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "otp_codes_org_scope" ON "otp_codes" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "price_list_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "price_list_items_org_scope" ON "price_list_items" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "price_lists" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "price_lists_org_scope" ON "price_lists" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "school_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "school_items_org_scope" ON "school_items" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "customisation_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customisation_jobs_org_scope" ON "customisation_jobs" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "delivery_dockets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "delivery_dockets_org_scope" ON "delivery_dockets" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "delivery_zones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "delivery_zones_org_scope" ON "delivery_zones" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "deposit_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "deposit_rules_org_scope" ON "deposit_rules" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "docket_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "docket_lines_org_scope" ON "docket_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "pickup_slots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "pickup_slots_org_scope" ON "pickup_slots" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "promotion_redemptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "promotion_redemptions_org_scope" ON "promotion_redemptions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "promotions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "promotions_org_scope" ON "promotions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "quote_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quote_lines_org_scope" ON "quote_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "quotes_org_scope" ON "quotes" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "return_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "return_lines_org_scope" ON "return_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "returns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "returns_org_scope" ON "returns" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "store_credit_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "store_credit_entries_org_scope" ON "store_credit_entries" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "company_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "company_documents_org_scope" ON "company_documents" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "contract_milestones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "contract_milestones_org_scope" ON "contract_milestones" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "shipment_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "shipment_lines_org_scope" ON "shipment_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "shipments_org_scope" ON "shipments" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "tender_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tender_documents_org_scope" ON "tender_documents" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "tenders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenders_org_scope" ON "tenders" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "conversations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "conversations_org_scope" ON "conversations" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "messages_org_scope" ON "messages" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "webhook_events_org_scope" ON "webhook_events" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
-- Returns, store credit, dockets and promotion redemptions are records: corrected, never deleted.
REVOKE DELETE, TRUNCATE ON "returns", "return_lines", "store_credit_entries", "delivery_dockets", "docket_lines", "promotion_redemptions", "consents" FROM mrloriku_app;
--> statement-breakpoint
-- Period lock (migration 0006) covers store credit.
CREATE TRIGGER "store_credit_entries_period_lock" BEFORE INSERT OR UPDATE ON "store_credit_entries" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
