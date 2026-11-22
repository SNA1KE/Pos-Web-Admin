-- Rollback for 0001_rls.sql. LOCAL DEV / RECOVERY ONLY.
--
-- Drops every object the RLS migration created: policies, the tenant-context
-- function, the `pos` schema, and the grants that depended on them.
--
-- It does NOT drop the tables; run 0000_down.sql for that.
--
-- Run as the migration role (pos_migrator) against the target database:
--   psql "$DIRECT_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/rollback/0001_down.sql

DROP POLICY IF EXISTS "tenant_isolation_stores" ON "stores";--> statement-breakpoint

DROP POLICY IF EXISTS "tenant_self_select" ON "tenants";--> statement-breakpoint

ALTER TABLE "stores" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "stores" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "tenants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_tenant_id() FROM pos_app;--> statement-breakpoint

REVOKE ALL ON SCHEMA "pos" FROM pos_app;--> statement-breakpoint

DROP FUNCTION IF EXISTS pos.current_tenant_id();--> statement-breakpoint

DROP SCHEMA IF EXISTS "pos";
