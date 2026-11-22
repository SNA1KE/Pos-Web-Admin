-- Reconcile the current Drizzle schema with the previously applied sale and
-- operational migrations. This migration is intentionally additive.

CREATE UNIQUE INDEX "customers_id_tenant_unique"
  ON "customers" USING btree ("id", "tenant_id");
--> statement-breakpoint

ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_customers" ON "customers"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT, UPDATE ON "customers" TO pos_app;
CREATE INDEX "idx_customers_tenant_active"
  ON "customers" ("tenant_id", "status", "deleted_at");
--> statement-breakpoint

ALTER TABLE "sales" ADD COLUMN "customer_id" uuid;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_points_earned" integer DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_points_redeemed" integer DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_redemption_amount" numeric(19, 6) DEFAULT '0';
--> statement-breakpoint
ALTER TABLE "sales"
  ADD CONSTRAINT "sales_customer_tenant_fk"
  FOREIGN KEY ("customer_id", "tenant_id")
  REFERENCES "public"."customers"("id", "tenant_id")
  ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint

ALTER TABLE "store_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "store_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_store_settings" ON "store_settings"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT, UPDATE ON "store_settings" TO pos_app;
--> statement-breakpoint

ALTER TABLE "sales_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_returns" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_sales_returns" ON "sales_returns"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT ON "sales_returns" TO pos_app;
--> statement-breakpoint

ALTER TABLE "sales_return_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_return_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_sales_return_lines" ON "sales_return_lines"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT ON "sales_return_lines" TO pos_app;
--> statement-breakpoint

ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_refunds" ON "refunds"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT ON "refunds" TO pos_app;
--> statement-breakpoint

ALTER TABLE "support_users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_users" FORCE ROW LEVEL SECURITY;
CREATE POLICY "support_users_deny_app" ON "support_users"
  FOR ALL USING (false) WITH CHECK (false);
--> statement-breakpoint
ALTER TABLE "support_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "support_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "support_sessions_deny_app" ON "support_sessions"
  FOR ALL USING (false) WITH CHECK (false);
--> statement-breakpoint

ALTER TABLE "commission_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commission_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commission_rules" ON "commission_rules"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT, UPDATE ON "commission_rules" TO pos_app;
--> statement-breakpoint
ALTER TABLE "commission_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commission_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_commission_records" ON "commission_records"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT ON "commission_records" TO pos_app;
--> statement-breakpoint
ALTER TABLE "tip_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tip_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation_tip_records" ON "tip_records"
  FOR ALL USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
GRANT SELECT, INSERT ON "tip_records" TO pos_app;
