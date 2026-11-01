CREATE TABLE "cost_adjustments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"extra_cost_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"in_stock_usd_cents" integer NOT NULL,
	"sold_usd_cents" integer NOT NULL,
	"avg_before" integer NOT NULL,
	"avg_after" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "po_extra_costs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"type" varchar(12) NOT NULL,
	"description" varchar(200),
	"amount" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"usd_cents" integer,
	"adjustment" boolean DEFAULT false NOT NULL,
	"added_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "po_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost" integer NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"destination_id" bigint NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"rate_date" date,
	"terms_days" integer NOT NULL,
	"reference" varchar(100),
	"expected_on" date,
	"note" text,
	"goods_total" bigint DEFAULT 0 NOT NULL,
	"est_usd_cents" bigint,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"ordered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "purchase_orders_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "receipt_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"receipt_id" bigint NOT NULL,
	"transfer_line_id" bigint NOT NULL,
	"po_line_id" bigint,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"reject_reason" varchar(20),
	"over_received" integer DEFAULT 0 NOT NULL,
	"landed_unit_usd_cents" integer,
	"avg_before" integer,
	"avg_after" integer
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"transfer_id" bigint NOT NULL,
	"po_id" bigint,
	"received_on" date NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"received_by" bigint NOT NULL,
	"ledger_group_id" varchar(40),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "returns_to_supplier" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"po_id" bigint,
	"location_id" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"reason" varchar(20) NOT NULL,
	"note" text,
	"credit_bill_id" bigint,
	"replacement_po_id" bigint,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "returns_to_supplier_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "rts_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"rts_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost_usd_cents" integer
);
--> statement-breakpoint
CREATE TABLE "stock_rules" (
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"min_qty" integer NOT NULL,
	"max_qty" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_rules_stock_item_id_location_id_pk" PRIMARY KEY("stock_item_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_allocations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"bill_id" bigint NOT NULL,
	"payment_id" bigint,
	"credit_id" bigint,
	"amount" bigint NOT NULL,
	"usd_cents" bigint NOT NULL,
	"costed_usd_cents" bigint NOT NULL,
	"fx_gain_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_bill_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"bill_id" bigint NOT NULL,
	"po_line_id" bigint,
	"stock_item_id" bigint,
	"description" varchar(200),
	"quantity" integer NOT NULL,
	"unit_cost" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_bills" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"kind" varchar(8) DEFAULT 'bill' NOT NULL,
	"supplier_id" bigint NOT NULL,
	"po_id" bigint,
	"rts_id" bigint,
	"supplier_ref" varchar(100) NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" varchar(3) NOT NULL,
	"total" bigint NOT NULL,
	"paid" bigint DEFAULT 0 NOT NULL,
	"costed_usd_cents" bigint NOT NULL,
	"cost_rate" numeric(18, 8) NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"match" varchar(12) DEFAULT 'matched' NOT NULL,
	"variances" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"variance_accepted_by" bigint,
	"variance_note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_bills_org_number_unique" UNIQUE("organisation_id","number"),
	CONSTRAINT "supplier_bills_ref_unique" UNIQUE("organisation_id","supplier_id","kind","supplier_ref")
);
--> statement-breakpoint
CREATE TABLE "supplier_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"supplier_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"supplier_sku" varchar(80),
	"case_pack" integer DEFAULT 1 NOT NULL,
	"min_order" integer DEFAULT 1 NOT NULL,
	"lead_time_days" integer,
	"last_cost" integer,
	"currency" varchar(3),
	"preferred" boolean DEFAULT false NOT NULL,
	CONSTRAINT "supplier_items_unique" UNIQUE("supplier_id","stock_item_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount" bigint NOT NULL,
	"usd_cents" bigint NOT NULL,
	"method" varchar(20) DEFAULT 'bank_transfer' NOT NULL,
	"reference" varchar(100),
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payments_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"country" varchar(2) NOT NULL,
	"phone" varchar(40),
	"email" varchar(200),
	"default_currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"terms_days" integer DEFAULT 30 NOT NULL,
	"lead_time_days" integer DEFAULT 14 NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "transfer_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"transfer_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint,
	"po_line_id" bigint,
	"quantity" integer NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"origin_id" bigint,
	"destination_id" bigint,
	"po_id" bigint,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shipped_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	CONSTRAINT "transfers_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"type" varchar(10) DEFAULT 'business' NOT NULL,
	"status" varchar(12) DEFAULT 'approved' NOT NULL,
	"phone" varchar(40),
	"email" varchar(200),
	"address" text,
	"tax_number" varchar(40),
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"credit_limit_cents" bigint DEFAULT 0 NOT NULL,
	"on_hold" boolean DEFAULT false NOT NULL,
	"hold_reason" varchar(200),
	"held_at" timestamp with time zone,
	"released_by" bigint,
	"released_at" timestamp with time zone,
	"hold_override_until" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"invoice_id" bigint,
	"issued_on" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"allocated_cents" bigint DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "customer_allocations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"invoice_id" bigint NOT NULL,
	"payment_id" bigint,
	"credit_note_id" bigint,
	"amount_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"received_on" date NOT NULL,
	"method" varchar(20) NOT NULL,
	"reference" varchar(100),
	"amount_cents" bigint NOT NULL,
	"allocated_cents" bigint DEFAULT 0 NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_payments_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"invoice_id" bigint NOT NULL,
	"description" varchar(300) NOT NULL,
	"variant_id" bigint,
	"lot_code" varchar(40),
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"total_cents" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"order_id" bigint,
	"customer_po" varchar(60),
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"subtotal_cents" bigint NOT NULL,
	"tax_cents" bigint DEFAULT 0 NOT NULL,
	"total_cents" bigint NOT NULL,
	"paid_cents" bigint DEFAULT 0 NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "sales_daily" (
	"organisation_id" bigint NOT NULL,
	"day" date NOT NULL,
	"location_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"orders" integer NOT NULL,
	"units" integer NOT NULL,
	"gross_cents" bigint NOT NULL,
	"discount_cents" bigint NOT NULL,
	"tax_cents" bigint NOT NULL,
	"cost_cents" bigint NOT NULL,
	"uncosted_net_cents" bigint NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_daily_organisation_id_day_location_id_category_id_pk" PRIMARY KEY("organisation_id","day","location_id","category_id")
);
--> statement-breakpoint
CREATE INDEX "cost_adjustments_created_idx" ON "cost_adjustments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "po_extra_costs_po_idx" ON "po_extra_costs" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "po_lines_po_idx" ON "po_lines" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_status_idx" ON "purchase_orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_idx" ON "purchase_orders" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "receipt_lines_po_line_idx" ON "receipt_lines" USING btree ("po_line_id");--> statement-breakpoint
CREATE INDEX "receipts_po_idx" ON "receipts" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "rts_lines_rts_idx" ON "rts_lines" USING btree ("rts_id");--> statement-breakpoint
CREATE INDEX "supplier_allocations_bill_idx" ON "supplier_allocations" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "supplier_bill_lines_bill_idx" ON "supplier_bill_lines" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "supplier_bills_status_idx" ON "supplier_bills" USING btree ("status","due_date");--> statement-breakpoint
CREATE INDEX "supplier_items_item_idx" ON "supplier_items" USING btree ("stock_item_id");--> statement-breakpoint
CREATE INDEX "transfer_lines_transfer_idx" ON "transfer_lines" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "transfers_po_idx" ON "transfers" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "transfers_status_idx" ON "transfers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "customer_allocations_invoice_idx" ON "customer_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoices_company_idx" ON "invoices" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "invoices_due_idx" ON "invoices" USING btree ("status","due_on");
--> statement-breakpoint
ALTER TABLE "suppliers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "suppliers_org_scope" ON "suppliers" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "supplier_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "supplier_items_org_scope" ON "supplier_items" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "purchase_orders_org_scope" ON "purchase_orders" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "po_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "po_lines_org_scope" ON "po_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "po_extra_costs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "po_extra_costs_org_scope" ON "po_extra_costs" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "transfers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "transfers_org_scope" ON "transfers" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "transfer_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "transfer_lines_org_scope" ON "transfer_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "receipts_org_scope" ON "receipts" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "receipt_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "receipt_lines_org_scope" ON "receipt_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "cost_adjustments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "cost_adjustments_org_scope" ON "cost_adjustments" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "supplier_bills" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "supplier_bills_org_scope" ON "supplier_bills" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "supplier_bill_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "supplier_bill_lines_org_scope" ON "supplier_bill_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "supplier_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "supplier_payments_org_scope" ON "supplier_payments" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "supplier_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "supplier_allocations_org_scope" ON "supplier_allocations" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "returns_to_supplier" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "returns_to_supplier_org_scope" ON "returns_to_supplier" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "rts_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "rts_lines_org_scope" ON "rts_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "stock_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_rules_org_scope" ON "stock_rules" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "companies_org_scope" ON "companies" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "invoices_org_scope" ON "invoices" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "invoice_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "invoice_lines_org_scope" ON "invoice_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "credit_notes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "credit_notes_org_scope" ON "credit_notes" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "customer_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customer_payments_org_scope" ON "customer_payments" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "customer_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "customer_allocations_org_scope" ON "customer_allocations" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "sales_daily" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "sales_daily_org_scope" ON "sales_daily" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
-- Financial and receiving records are never deleted: they are voided or cancelled instead.
REVOKE DELETE, TRUNCATE ON "purchase_orders", "receipts", "receipt_lines", "cost_adjustments", "supplier_bills", "supplier_bill_lines", "supplier_payments", "supplier_allocations", "returns_to_supplier", "transfers", "invoices", "invoice_lines", "credit_notes", "customer_payments", "customer_allocations" FROM mrloriku_app;
--> statement-breakpoint
-- Period lock (migration 0006) covers the phase 2 records too.
CREATE TRIGGER "receipts_period_lock" BEFORE INSERT OR UPDATE ON "receipts" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('received_on');
--> statement-breakpoint
CREATE TRIGGER "cost_adjustments_period_lock" BEFORE INSERT OR UPDATE ON "cost_adjustments" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
--> statement-breakpoint
CREATE TRIGGER "supplier_bills_period_lock" BEFORE INSERT OR UPDATE ON "supplier_bills" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('bill_date');
--> statement-breakpoint
CREATE TRIGGER "supplier_payments_period_lock" BEFORE INSERT OR UPDATE ON "supplier_payments" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('paid_on');
--> statement-breakpoint
CREATE TRIGGER "supplier_allocations_period_lock" BEFORE INSERT OR UPDATE ON "supplier_allocations" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
--> statement-breakpoint
CREATE TRIGGER "invoices_period_lock" BEFORE INSERT OR UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('issued_on');
--> statement-breakpoint
CREATE TRIGGER "credit_notes_period_lock" BEFORE INSERT OR UPDATE ON "credit_notes" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('issued_on');
--> statement-breakpoint
CREATE TRIGGER "customer_payments_period_lock" BEFORE INSERT OR UPDATE ON "customer_payments" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('received_on');
--> statement-breakpoint
CREATE TRIGGER "customer_allocations_period_lock" BEFORE INSERT OR UPDATE ON "customer_allocations" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
