-- One-time database setup, run as a PostgreSQL superuser (locally: your Mac user; on the VPS: postgres).
--   psql -d postgres -v app_password="'...'" -f scripts/db-roles.sql
--
-- mrloriku      owns the tables; used for migrations and imports (MIGRATION_DATABASE_URL)
-- mrloriku_app  what the website and worker connect as (DATABASE_URL); no ownership, so row-level
--               security applies to it, and it can only insert into and read the audit log
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mrloriku_app') THEN
    CREATE ROLE mrloriku_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE mrloriku_app PASSWORD :app_password;
