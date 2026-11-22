-- The composite tenant-aware foreign keys below reference these unique indexes, so
-- they must exist before the ALTER TABLE statements. Drizzle emits new indexes at
-- the end by default; this migration is intentionally ordered for PostgreSQL.
CREATE UNIQUE INDEX "product_variants_id_tenant_unique" ON "product_variants" USING btree ("id","tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stores_id_tenant_unique" ON "stores" USING btree ("id","tenant_id");--> statement-breakpoint

CREATE TABLE "inventory_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"client_request_id" uuid NOT NULL,
	"request_fingerprint" text NOT NULL,
	"quantity_delta" numeric NOT NULL,
	"low_stock_threshold" numeric,
	"reason" text NOT NULL,
	"reference" text,
	"note" text,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_adjustments_delta_nonzero_check" CHECK ("inventory_adjustments"."quantity_delta" <> 0),
	CONSTRAINT "inventory_adjustments_threshold_nonnegative_check" CHECK ("inventory_adjustments"."low_stock_threshold" is null or "inventory_adjustments"."low_stock_threshold" >= 0),
	CONSTRAINT "inventory_adjustments_request_fingerprint_check" CHECK ("inventory_adjustments"."request_fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "inventory_adjustments_reason_length_check" CHECK (char_length("inventory_adjustments"."reason") between 1 and 200),
	CONSTRAINT "inventory_adjustments_reference_length_check" CHECK ("inventory_adjustments"."reference" is null or char_length("inventory_adjustments"."reference") between 1 and 100),
	CONSTRAINT "inventory_adjustments_note_length_check" CHECK ("inventory_adjustments"."note" is null or char_length("inventory_adjustments"."note") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "inventory_balances" (
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" numeric DEFAULT '0' NOT NULL,
	"low_stock_threshold" numeric,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_balances_pkey" PRIMARY KEY("tenant_id","store_id","variant_id"),
	CONSTRAINT "inventory_balances_quantity_nonnegative_check" CHECK ("inventory_balances"."quantity" >= 0),
	CONSTRAINT "inventory_balances_threshold_nonnegative_check" CHECK ("inventory_balances"."low_stock_threshold" is null or "inventory_balances"."low_stock_threshold" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"adjustment_id" uuid,
	"quantity_delta" numeric NOT NULL,
	"quantity_before" numeric NOT NULL,
	"quantity_after" numeric NOT NULL,
	"reason" text NOT NULL,
	"reference" text,
	"note" text,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_movements_delta_nonzero_check" CHECK ("inventory_movements"."quantity_delta" <> 0),
	CONSTRAINT "inventory_movements_quantity_before_nonnegative_check" CHECK ("inventory_movements"."quantity_before" >= 0),
	CONSTRAINT "inventory_movements_quantity_after_nonnegative_check" CHECK ("inventory_movements"."quantity_after" >= 0),
	CONSTRAINT "inventory_movements_equation_check" CHECK ("inventory_movements"."quantity_after" = "inventory_movements"."quantity_before" + "inventory_movements"."quantity_delta"),
	CONSTRAINT "inventory_movements_reason_length_check" CHECK (char_length("inventory_movements"."reason") between 1 and 200),
	CONSTRAINT "inventory_movements_reference_length_check" CHECK ("inventory_movements"."reference" is null or char_length("inventory_movements"."reference") between 1 and 100),
	CONSTRAINT "inventory_movements_note_length_check" CHECK ("inventory_movements"."note" is null or char_length("inventory_movements"."note") between 1 and 1000)
);
--> statement-breakpoint

CREATE UNIQUE INDEX "inventory_adjustments_id_tenant_unique" ON "inventory_adjustments" USING btree ("id","tenant_id");--> statement-breakpoint

ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_variant_tenant_fk" FOREIGN KEY ("variant_id","tenant_id") REFERENCES "public"."product_variants"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "inventory_adjustments" ADD CONSTRAINT "inventory_adjustments_actor_membership_fk" FOREIGN KEY ("tenant_id","actor_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_variant_tenant_fk" FOREIGN KEY ("variant_id","tenant_id") REFERENCES "public"."product_variants"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_tenant_fk" FOREIGN KEY ("variant_id","tenant_id") REFERENCES "public"."product_variants"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_adjustment_tenant_fk" FOREIGN KEY ("adjustment_id","tenant_id") REFERENCES "public"."inventory_adjustments"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_actor_membership_fk" FOREIGN KEY ("tenant_id","actor_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_adjustments_tenant_request_unique" ON "inventory_adjustments" USING btree ("tenant_id","client_request_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustments_tenant_store_idx" ON "inventory_adjustments" USING btree ("tenant_id","store_id");--> statement-breakpoint
CREATE INDEX "inventory_adjustments_tenant_variant_idx" ON "inventory_adjustments" USING btree ("tenant_id","variant_id");--> statement-breakpoint
CREATE INDEX "inventory_balances_tenant_store_idx" ON "inventory_balances" USING btree ("tenant_id","store_id");--> statement-breakpoint
CREATE INDEX "inventory_balances_tenant_variant_idx" ON "inventory_balances" USING btree ("tenant_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_tenant_adjustment_unique" ON "inventory_movements" USING btree ("tenant_id","adjustment_id") WHERE "inventory_movements"."adjustment_id" is not null;--> statement-breakpoint
CREATE INDEX "inventory_movements_tenant_store_variant_time_idx" ON "inventory_movements" USING btree ("tenant_id","store_id","variant_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_movements_tenant_store_time_idx" ON "inventory_movements" USING btree ("tenant_id","store_id","created_at");
-- ---------------------------------------------------------------------------
-- INV-01 tenant isolation and least-privilege grants
-- ---------------------------------------------------------------------------
-- Balances are mutable under a row lock. Adjustment requests and movements are
-- append-only for pos_app: neither receives UPDATE or DELETE. Movement correction
-- happens by appending a compensating movement, never by editing history.

ALTER TABLE "inventory_balances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_balances" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_inventory_balances" ON "inventory_balances"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "inventory_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_adjustments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_inventory_adjustments" ON "inventory_adjustments"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "inventory_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "inventory_movements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_inventory_movements" ON "inventory_movements"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "inventory_balances" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "inventory_adjustments" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "inventory_movements" TO pos_app;
