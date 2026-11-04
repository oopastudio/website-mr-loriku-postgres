CREATE TABLE "bank_imports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account" varchar(60) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"lines" integer NOT NULL,
	"new_lines" integer NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	"imported_by" bigint NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"import_id" bigint NOT NULL,
	"account" varchar(60) NOT NULL,
	"line_hash" varchar(64) NOT NULL,
	"posted_on" date NOT NULL,
	"description" text NOT NULL,
	"reference" varchar(200),
	"amount_cents" integer NOT NULL,
	"status" varchar(12) DEFAULT 'unmatched' NOT NULL,
	"payment_id" bigint,
	"matched_by" bigint,
	"matched_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "bank_lines_hash_unique" UNIQUE("organisation_id","line_hash")
);
--> statement-breakpoint
CREATE TABLE "daily_runs" (
	"organisation_id" bigint NOT NULL,
	"job" varchar(30) NOT NULL,
	"day" date NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_runs_organisation_id_job_day_pk" PRIMARY KEY("organisation_id","job","day")
);
--> statement-breakpoint
CREATE TABLE "period_locks" (
	"organisation_id" bigint NOT NULL,
	"period" varchar(7) NOT NULL,
	"status" varchar(10) DEFAULT 'closed' NOT NULL,
	"closed_by" bigint NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_by" bigint,
	"reopened_at" timestamp with time zone,
	"reopen_reason" text,
	CONSTRAINT "period_locks_organisation_id_period_pk" PRIMARY KEY("organisation_id","period")
);
--> statement-breakpoint
CREATE INDEX "bank_lines_status_idx" ON "bank_lines" USING btree ("status","posted_on");
--> statement-breakpoint
ALTER TABLE "bank_imports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bank_imports_org_scope" ON "bank_imports" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "bank_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bank_lines_org_scope" ON "bank_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "period_locks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "period_locks_org_scope" ON "period_locks" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "daily_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "daily_runs_org_scope" ON "daily_runs" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "bank_imports", "bank_lines", "period_locks" FROM mrloriku_app;
--> statement-breakpoint
-- Period lock (spec section 12): nothing dated in a closed month can be written or moved. A change made
-- today to a record from a closed month (a void, a payment matched) is dated today and allowed.
CREATE FUNCTION period_is_closed(p_org bigint, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM period_locks WHERE organisation_id = p_org AND status = 'closed'
                 AND period = to_char(p_at AT TIME ZONE 'Asia/Dili', 'YYYY-MM'))
$$;
--> statement-breakpoint
CREATE FUNCTION enforce_period_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  col text := TG_ARGV[0];
  new_at timestamptz;
  old_at timestamptz;
BEGIN
  EXECUTE format('SELECT ($1).%I', col) INTO new_at USING NEW;
  IF TG_OP = 'UPDATE' THEN
    EXECUTE format('SELECT ($1).%I', col) INTO old_at USING OLD;
    IF new_at IS NOT DISTINCT FROM old_at THEN RETURN NEW; END IF;
    IF period_is_closed(OLD.organisation_id, old_at) THEN
      RAISE EXCEPTION 'period_closed: % is in a closed month', to_char(old_at AT TIME ZONE 'Asia/Dili', 'YYYY-MM') USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF new_at IS NOT NULL AND period_is_closed(NEW.organisation_id, new_at) THEN
    RAISE EXCEPTION 'period_closed: % is in a closed month', to_char(new_at AT TIME ZONE 'Asia/Dili', 'YYYY-MM') USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "orders_period_lock" BEFORE INSERT OR UPDATE ON "orders" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
--> statement-breakpoint
CREATE TRIGGER "payments_period_lock" BEFORE INSERT OR UPDATE ON "payments" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
--> statement-breakpoint
CREATE TRIGGER "cash_movements_period_lock" BEFORE INSERT OR UPDATE ON "cash_movements" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
--> statement-breakpoint
CREATE TRIGGER "cash_sessions_period_lock" BEFORE INSERT OR UPDATE ON "cash_sessions" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('opened_at');
--> statement-breakpoint
CREATE TRIGGER "ledger_entries_period_lock" BEFORE INSERT OR UPDATE ON "ledger_entries" FOR EACH ROW EXECUTE FUNCTION enforce_period_lock('created_at');
