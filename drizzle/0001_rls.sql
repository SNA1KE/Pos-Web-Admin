-- Tenant isolation: RLS helpers, policies and grants.
--
-- Custom migration (drizzle-kit generate --custom). It runs AFTER 0000_init.sql
-- because it depends on the tables. It must run as the migration role
-- (pos_migrator), which owns the tables; roles must already exist (db/bootstrap).
--
-- Design notes worth keeping next to the SQL:
--
-- 1. Policies call pos.current_tenant_id() instead of inlining
--    `nullif(current_setting('app.tenant_id', true), '')::uuid`.
--    The function turns missing, empty AND malformed input into NULL, so a
--    programming error degrades to "no rows" instead of raising 22P02 (which would
--    be a 500) and never to a bypass. `tenant_id = NULL` is NULL, which filters
--    every row for SELECT and fails WITH CHECK for writes.
--
-- 2. STABLE lets the planner evaluate it once per statement rather than per row.
--
-- 3. This is the single indirection point for strengthening the mechanism later:
--    a future SECURITY DEFINER version can validate an opaque session handle
--    against auth tables the app role cannot read, without touching any policy,
--    table or grant.
--
-- 4. The function is SECURITY INVOKER: it only reads a setting, so it needs no
--    elevated privileges. Keeping it invoker avoids definer search_path risk.

CREATE SCHEMA IF NOT EXISTS "pos";--> statement-breakpoint

REVOKE ALL ON SCHEMA "pos" FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION pos.current_tenant_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $$
DECLARE
  raw text;
BEGIN
  raw := nullif(current_setting('app.tenant_id', true), '');

  IF raw IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN raw::uuid;
EXCEPTION
  WHEN others THEN
    -- Malformed context (e.g. 'not-a-uuid') fails closed instead of erroring.
    RETURN NULL;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_tenant_id() FROM PUBLIC;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "stores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- FORCE matters: without it the table OWNER silently bypasses its own policies.
-- Forcing means an accidental future `ALTER TABLE ... OWNER TO pos_app` cannot be
-- used to bypass isolation, and it is verified by test G8. The cost (documented in
-- db/README.md) is that data migrations and fixtures must set the context too.
ALTER TABLE "stores" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- A tenant may read only its own root row. No INSERT/UPDATE/DELETE policy exists,
-- and no write privileges are granted, so provisioning stays administrative.
CREATE POLICY "tenant_self_select" ON "tenants"
  FOR SELECT
  USING ("id" = pos.current_tenant_id());--> statement-breakpoint

-- One policy for all commands. USING filters reads and the rows an UPDATE/DELETE
-- may target; WITH CHECK rejects writes that would place a row under another tenant.
CREATE POLICY "tenant_isolation_stores" ON "stores"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Least-privilege grants for the runtime role
-- ---------------------------------------------------------------------------
-- Deliberately absent: DELETE (soft delete only), TRUNCATE, REFERENCES, TRIGGER,
-- ALL/ALTER/DROP/CREATE, and any privilege on drizzle.__drizzle_migrations.

GRANT USAGE ON SCHEMA "pos" TO pos_app;--> statement-breakpoint

GRANT SELECT ON "tenants" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "stores" TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_tenant_id() TO pos_app;
