-- Database roles for the POS platform.
--
-- Applied once per environment by an administrator (superuser) BEFORE migrations.
-- Idempotent: safe to re-run.
--
-- Run against the application database, e.g.
--   psql "$DIRECT_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/bootstrap/0001_roles.sql
--
-- Deliberate choices:
--  * No CREATEDB / CREATEROLE / BYPASSRLS, and neither role is a superuser.
--  * pos_app is NOT a member of pos_migrator, so it can never SET ROLE to the owner.
--  * No ALTER DEFAULT PRIVILEGES: table privileges are granted explicitly in the
--    migration that creates each table, so a new table is not silently writable.
--
-- Passwords are NOT set here. Provision them through your secret manager, or:
--   ALTER ROLE pos_app PASSWORD '...';
--   ALTER ROLE pos_migrator PASSWORD '...';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_migrator') THEN
    CREATE ROLE pos_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    CREATE ROLE pos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

-- Runtime hygiene. A transaction left open on a pooled connection is a availability
-- hazard and would hold row locks (including the per-tenant outbox counter later).
ALTER ROLE pos_app SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE pos_app SET timezone = 'UTC';
ALTER ROLE pos_migrator SET timezone = 'UTC';

-- The application needs to reach the schema that holds the RLS helper function and
-- the tables. `pos` is created by the RLS migration; USAGE is granted there.
GRANT USAGE ON SCHEMA public TO pos_app;
