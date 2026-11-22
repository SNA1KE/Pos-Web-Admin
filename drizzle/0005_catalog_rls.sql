-- CAT-01: RLS policies and least-privilege grants for catalog + outbox tables.
--
-- Runs as the migration role (pos_migrator), after 0004_catalog.sql created the
-- tables. The tenant context mechanism is the approved Tier 2 one; nothing here
-- reads a tenant id supplied by a caller.
--
-- Rules applied to every tenant-owned table below (see db/README.md):
--   1. ENABLE and FORCE ROW LEVEL SECURITY.
--   2. One policy for ALL with USING and WITH CHECK against pos.current_tenant_id().
--   3. No DELETE grant.
--   4. Every non-primary unique index includes tenant_id (already true in 0004).
--
-- The outbox is append-only at the privilege level: pos_app gets SELECT and INSERT
-- only, so an emitted event cannot be rewritten or deleted by the application.

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------

ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "products" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_products" ON "products"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Product variants
-- ---------------------------------------------------------------------------

ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "product_variants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_product_variants" ON "product_variants"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Sync counters
-- ---------------------------------------------------------------------------

ALTER TABLE "sync_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "sync_counters" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_sync_counters" ON "sync_counters"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Outbox events
-- ---------------------------------------------------------------------------

ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- SELECT is required so a future pull endpoint can page committed events for the
-- caller's tenant. INSERT is required to emit. UPDATE and DELETE are deliberately
-- absent from the grants below, which makes the table append-only for pos_app.
CREATE POLICY "tenant_isolation_outbox_events" ON "outbox_events"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Least-privilege grants for the runtime role
-- ---------------------------------------------------------------------------
-- Deliberately absent: DELETE, TRUNCATE, REFERENCES, TRIGGER, ALTER/DROP/CREATE.

GRANT SELECT, INSERT, UPDATE ON "products" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "product_variants" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "sync_counters" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "outbox_events" TO pos_app;
