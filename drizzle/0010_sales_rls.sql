-- SALE-01: tenant isolation, append-only sales history, and employee lookup.
--
-- Runs after 0009 created the tables. Every tenant-owned table is ENABLEd and
-- FORCEd with the same proven-tenant policy used by catalog/inventory.
--
-- Financial history is append-only at the privilege level:
--   * sales / sale_lines / sale_tenders: SELECT + INSERT only.
--   * store_checkout_settings: SELECT + INSERT + UPDATE (configuration can change;
--     historical sales snapshot the values they used).
-- No DELETE or TRUNCATE is granted.

ALTER TABLE "store_checkout_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "store_checkout_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_store_checkout_settings" ON "store_checkout_settings"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sales" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_sales" ON "sales"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "sale_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sale_lines" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_sale_lines" ON "sale_lines"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "sale_tenders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sale_tenders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_sale_tenders" ON "sale_tenders"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- Runtime grants. The sequence behind bigserial sale_number must be usable by the
-- runtime role, otherwise INSERT into sales fails after all validation has passed.
GRANT SELECT, INSERT ON "sales" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "sale_lines" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "sale_tenders" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "store_checkout_settings" TO pos_app;--> statement-breakpoint

GRANT USAGE, SELECT ON SEQUENCE "sales_sale_number_seq" TO pos_app;--> statement-breakpoint

-- Employee listing for authenticated merchant sessions and enrolled devices.
--
-- Tenant context is still proven by pos.current_tenant_id(); the function adds no
-- caller-supplied tenant parameter. Only active memberships and undeleted users in
-- the current tenant are returned. The email is needed to select an employee on a
-- terminal and to render the audit trail in the admin.
CREATE OR REPLACE FUNCTION auth.list_tenant_members()
RETURNS TABLE (user_id uuid, email text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT m.user_id, u.email, m.role
    FROM auth.memberships m
    JOIN auth.users u ON u.id = m.user_id
   WHERE m.tenant_id = pos.current_tenant_id()
     AND m.revoked_at IS NULL
     AND u.deleted_at IS NULL
   ORDER BY u.email
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.list_tenant_members() FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.list_tenant_members() TO pos_app;
