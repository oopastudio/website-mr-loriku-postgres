-- One-time local database setup for the PostgreSQL build, run as a superuser:
--   psql -d postgres -v app_password="'...'" -f scripts/db-roles.sql
--
-- One login owns the tables and is used by the site, migrations and scripts (DATABASE_URL). Queries filter by
-- organisation themselves; there is no row-level security. On Coolify the database and its user come with the
-- PostgreSQL resource instead, and this file isn't used.
CREATE ROLE mrloriku LOGIN PASSWORD :app_password;
CREATE DATABASE mrloriku OWNER mrloriku ENCODING 'UTF8' TEMPLATE template0;
