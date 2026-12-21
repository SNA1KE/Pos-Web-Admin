-- INV-02: store-to-store stock transfers.
--
-- Sending takes stock out of the source store at once; receiving adds it to the
-- destination. Cancelling before receipt puts it back in the source. The header keeps
-- what was sent; every stock effect is a row in the append-only movement ledger.
CREATE TABLE "inventory_transfers" (
  "id" uuid PRIMARY KEY NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id"),
  "from_store_id" uuid NOT NULL,
  "to_store_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "quantity" numeric NOT NULL,
  "status" text DEFAULT 'in_transit' NOT NULL,
  "note" text,
  "sent_by" uuid NOT NULL,
  "sent_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_by" uuid,
  "closed_at" timestamp with time zone,
  CONSTRAINT "inventory_transfers_from_store_tenant_fk" FOREIGN KEY ("from_store_id", "tenant_id")
    REFERENCES "public"."stores"("id", "tenant_id") ON DELETE restrict,
  CONSTRAINT "inventory_transfers_to_store_tenant_fk" FOREIGN KEY ("to_store_id", "tenant_id")
    REFERENCES "public"."stores"("id", "tenant_id") ON DELETE restrict,
  CONSTRAINT "inventory_transfers_variant_tenant_fk" FOREIGN KEY ("variant_id", "tenant_id")
    REFERENCES "public"."product_variants"("id", "tenant_id") ON DELETE restrict,
  CONSTRAINT "inventory_transfers_sent_by_fk" FOREIGN KEY ("tenant_id", "sent_by")
    REFERENCES "auth"."memberships"("tenant_id", "user_id") ON DELETE restrict,
  CONSTRAINT "inventory_transfers_closed_by_fk" FOREIGN KEY ("tenant_id", "closed_by")
    REFERENCES "auth"."memberships"("tenant_id", "user_id") ON DELETE restrict,
  CONSTRAINT "inventory_transfers_different_stores_check" CHECK ("from_store_id" <> "to_store_id"),
  CONSTRAINT "inventory_transfers_quantity_positive_check" CHECK ("quantity" > 0),
  CONSTRAINT "inventory_transfers_status_check"
    CHECK ("status" in ('in_transit', 'received', 'cancelled')),
  CONSTRAINT "inventory_transfers_closed_check"
    CHECK (("status" = 'in_transit') = ("closed_at" IS NULL) AND ("closed_at" IS NULL) = ("closed_by" IS NULL)),
  CONSTRAINT "inventory_transfers_note_length_check"
    CHECK ("note" IS NULL OR char_length("note") between 1 and 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_transfers_id_tenant_unique" ON "inventory_transfers" ("id", "tenant_id");
--> statement-breakpoint
CREATE INDEX "inventory_transfers_tenant_time_idx" ON "inventory_transfers" ("tenant_id", "sent_at");
--> statement-breakpoint
ALTER TABLE "inventory_transfers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_transfers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation_inventory_transfers" ON "inventory_transfers"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT ON "inventory_transfers" TO pos_app;
--> statement-breakpoint
GRANT UPDATE ("status", "closed_by", "closed_at") ON "inventory_transfers" TO pos_app;
--> statement-breakpoint

ALTER TABLE "inventory_movements" ADD COLUMN "transfer_id" uuid;
--> statement-breakpoint
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_transfer_tenant_fk"
  FOREIGN KEY ("transfer_id", "tenant_id")
  REFERENCES "public"."inventory_transfers"("id", "tenant_id") ON DELETE restrict;
--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_tenant_transfer_reason_unique"
  ON "inventory_movements" ("tenant_id", "transfer_id", "reason")
  WHERE "transfer_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "inventory_movements" DROP CONSTRAINT "inventory_movements_single_source_check";
--> statement-breakpoint
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_single_source_check"
  CHECK (num_nonnulls("adjustment_id", "sale_id", "return_id", "transfer_id") = 1);
