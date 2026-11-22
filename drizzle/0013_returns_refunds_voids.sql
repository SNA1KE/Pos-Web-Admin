-- RET-01: Returns, Voids, and Refunds
--
-- New tables and modifications for return/void/refund support.
-- All tables are tenant-isolated via pos.current_tenant_id() RLS policy.
-- pos_app has SELECT, INSERT on new tables (no UPDATE/DELETE/TRUNCATE).

-- ---------------------------------------------------------------------------
-- sales_returns: return header records
-- ---------------------------------------------------------------------------
CREATE TABLE "sales_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenantId" uuid NOT NULL,
	"storeId" uuid NOT NULL,
	"saleId" uuid NOT NULL,
	"saleNumber" bigserial NOT NULL,
	"employeeUserId" uuid NOT NULL,
	"shiftId" uuid,
	"status" text NOT NULL DEFAULT 'requested',
	"reason" text NOT NULL,
	"disposition" text,           -- 'restock' or null for non-restock
	"requestedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"completedAt" timestamp with time zone,
	"rejectedAt" timestamp with time zone,
	"managerUserId" uuid,
	"managerApprovedAt" timestamp with time zone,
	"currencyCode" text NOT NULL,
	"currencyScale" smallint NOT NULL,
	CONSTRAINT "sales_returns_status_check" CHECK (
		"status" in ('requested', 'completed', 'rejected', 'pending-sync')
	),
	CONSTRAINT "sales_returns_reason_length_check" CHECK (
		char_length("reason") between 1 and 200
	),
	CONSTRAINT "sales_returns_disposition_check" CHECK (
		"disposition" IS NULL OR "disposition" in ('restock', 'damaged', 'unsellable')
	)
);

-- ---------------------------------------------------------------------------
-- sales_return_lines: individual line items within a return
-- ---------------------------------------------------------------------------
CREATE TABLE "sales_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenantId" uuid NOT NULL,
	"returnId" uuid NOT NULL,
	"saleLineId" uuid NOT NULL,
	"variantId" uuid NOT NULL,
	"sku" text NOT NULL,
	"productName" text NOT NULL,
	"variantName" text NOT NULL,
	"description" text,
	"soldQuantity" numeric NOT NULL,
	"returnedQuantity" numeric NOT NULL,
	"unitPrice" numeric NOT NULL,
	"discount" numeric NOT NULL,
	"taxRate" numeric NOT NULL,
	"taxAmount" numeric NOT NULL,
	"lineTotal" numeric NOT NULL,
	CONSTRAINT "sales_return_lines_return_fk" FOREIGN KEY ("tenantId","returnId") REFERENCES "public"."sales_returns"("tenantId","id") ON DELETE cascade ON UPDATE restrict,
	CONSTRAINT "sales_return_lines_sale_line_fk" FOREIGN KEY ("tenantId","saleLineId") REFERENCES "public"."sale_lines"("tenantId","id") ON DELETE restrict ON UPDATE restrict,
	CONSTRAINT "sales_return_lines_quantity_check" CHECK ("returnedQuantity" > 0),
	CONSTRAINT "sales_return_lines_must_not_exceed_sold_check" CHECK ("returnedQuantity" <= "soldQuantity")
);

-- Create index for fast lookup of remaining returnable quantity per line
CREATE INDEX "sales_return_lines_return_sale_line_idx" ON "sales_return_lines" ("tenantId","saleLineId");

-- ---------------------------------------------------------------------------
-- refunds: refund records linked to returns (or directly to sales when no return)
-- ---------------------------------------------------------------------------
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenantId" uuid NOT NULL,
	"returnId" uuid,                   -- NULL when refund is issued without a return (e.g. void→refund)
	"saleId" uuid,                     -- for direct refund without return header
	"employeeUserId" uuid NOT NULL,
	"shiftId" uuid,
	"status" text NOT NULL DEFAULT 'pending',
	"refundMethod" text NOT NULL,      -- 'cash' | 'check' | 'external_terminal'
	"tenderTypeFromSale" text,         -- which tender from the original sale
	"amount" numeric NOT NULL,
	"reference" text,                  -- check number or terminal reference
	"externalResult" text,             -- external terminal result code
	"refundedAt" timestamp with time zone,
	"processedAt" timestamp with time zone,
	CONSTRAINT "refunds_status_check" CHECK (
		"status" in ('pending', 'completed', 'rejected', 'failed')
	),
	CONSTRAINT "refunds_refundMethod_check" CHECK (
		"refundMethod" in ('cash', 'check', 'external_terminal')
	),
	CONSTRAINT "refunds_reason_length_check" CHECK (char_length("reference") between 1 and 200),
	CONSTRAINT "refunds_external_result_length_check" CHECK (char_length("externalResult") between 1 and 2000)
);

-- ---------------------------------------------------------------------------
-- Modify inventory_movements: add returnId column and update single-source constraint
-- ---------------------------------------------------------------------------
-- Add returnId column (nullable; exactly one of adjustmentId / saleId / returnId must be set)
ALTER TABLE "inventory_movements" ADD COLUMN "returnId" uuid;

-- Drop the existing single-source check and replace with one that includes returnId
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE table_name = 'inventory_movements'
        AND constraint_name = 'inventory_movements_single_source_check'
    ) THEN
        ALTER TABLE "inventory_movements" DROP CONSTRAINT "inventory_movements_single_source_check";
    END IF;
END$$;

-- Re-add the constraint including returnId
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_single_source_check"
    CHECK ((("adjustmentId" IS NOT NULL)::int + ("saleId" IS NOT NULL)::int + ("returnId" IS NOT NULL)::int) = 1);

-- Add foreign key for returnId (when set)
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_return_fk"
    FOREIGN KEY ("tenantId","returnId") REFERENCES "public"."sales_returns"("tenantId","id") ON DELETE restrict ON UPDATE restrict;

-- Add indexes for returnId queries
CREATE INDEX "inventory_movements_return_idx" ON "inventory_movements" ("tenantId","returnId");
CREATE INDEX "inventory_movements_tenant_return_variant_idx" ON "inventory_movements" ("tenantId","returnId","variantId");

-- ---------------------------------------------------------------------------
-- Tenant RLS policies for new tables
-- ---------------------------------------------------------------------------
ALTER TABLE "sales_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_returns" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_sales_returns" ON "sales_returns"
  FOR ALL
  USING ("tenantId" = pos.current_tenant_id())
  WITH CHECK ("tenantId" = pos.current_tenant_id());

ALTER TABLE "sales_return_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_return_lines" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_sales_return_lines" ON "sales_return_lines"
  FOR ALL
  USING ("tenantId" = pos.current_tenant_id())
  WITH CHECK ("tenantId" = pos.current_tenant_id());

ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_refunds" ON "refunds"
  FOR ALL
  USING ("tenantId" = pos.current_tenant_id())
  WITH CHECK ("tenantId" = pos.current_tenant_id());

-- Grant SELECT, INSERT to pos_app (append-only; no UPDATE/DELETE/TRUNCATE)
GRANT SELECT, INSERT ON "sales_returns" TO pos_app;
GRANT SELECT, INSERT ON "sales_return_lines" TO pos_app;
GRANT SELECT, INSERT ON "refunds" TO pos_app;

-- Grant usage of the bigserial sequence for saleNumber within sales_returns
-- (saleNumber is bigserial but owned by this table; pos_app needs USAGE)
GRANT USAGE, SELECT ON SEQUENCE "sales_sale_number_seq" TO pos_app;

-- Grant EXECUTE on the tenant-resolution function (already granted, but ensure it works)
GRANT EXECUTE ON FUNCTION auth.current_tenant_id() TO pos_app;