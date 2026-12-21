-- RET-02: make returns, refunds and voids executable.
--
-- A void is a completed return of every line with kind = 'void'. Sales stay
-- append-only; corrections are reversal rows, never edits to the original.

-- The original constraint compared tenant_id with sale_lines.id, so no return line
-- could ever be inserted.
ALTER TABLE "sales_return_lines" DROP CONSTRAINT "sales_return_lines_sale_line_fk";
--> statement-breakpoint
ALTER TABLE "sales_return_lines"
  ADD CONSTRAINT "sales_return_lines_sale_line_fk"
  FOREIGN KEY ("sale_line_id", "tenant_id")
  REFERENCES "public"."sale_lines"("id", "tenant_id") ON DELETE restrict;
--> statement-breakpoint

ALTER TABLE "sales_returns" ADD COLUMN "kind" text DEFAULT 'return' NOT NULL;
--> statement-breakpoint
ALTER TABLE "sales_returns"
  ADD CONSTRAINT "sales_returns_kind_check" CHECK ("kind" in ('return', 'void'));
--> statement-breakpoint
CREATE UNIQUE INDEX "sales_returns_one_void_per_sale"
  ON "sales_returns" ("tenant_id", "sale_id") WHERE "kind" = 'void';
--> statement-breakpoint

-- Only the decision columns may change; what was returned and why stays immutable.
GRANT UPDATE ("status", "completed_at", "rejected_at", "manager_user_id", "manager_approved_at")
  ON "sales_returns" TO pos_app;
--> statement-breakpoint

ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive_check" CHECK ("amount" > 0);
--> statement-breakpoint
ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_shift_tenant_fk"
  FOREIGN KEY ("shift_id", "tenant_id")
  REFERENCES "public"."shifts"("id", "tenant_id") ON DELETE restrict;
--> statement-breakpoint
CREATE INDEX "refunds_tenant_shift_idx" ON "refunds" ("tenant_id", "shift_id");
--> statement-breakpoint

-- Restocked goods are a third, explicit source of inventory movements.
ALTER TABLE "inventory_movements" ADD COLUMN "return_id" uuid;
--> statement-breakpoint
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_return_tenant_fk"
  FOREIGN KEY ("return_id", "tenant_id")
  REFERENCES "public"."sales_returns"("id", "tenant_id") ON DELETE restrict;
--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_tenant_return_variant_unique"
  ON "inventory_movements" ("tenant_id", "return_id", "variant_id")
  WHERE "return_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "inventory_movements" DROP CONSTRAINT "inventory_movements_single_source_check";
--> statement-breakpoint
ALTER TABLE "inventory_movements"
  ADD CONSTRAINT "inventory_movements_single_source_check"
  CHECK (num_nonnulls("adjustment_id", "sale_id", "return_id") = 1);
