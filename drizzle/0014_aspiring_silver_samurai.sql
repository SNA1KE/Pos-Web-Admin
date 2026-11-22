CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"return_id" uuid,
	"sale_id" uuid,
	"employee_user_id" uuid NOT NULL,
	"shift_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"refund_method" text NOT NULL,
	"tender_type_from_sale" text,
	"amount" numeric(19, 6) NOT NULL,
	"reference" text,
	"external_result" text,
	"refunded_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	CONSTRAINT "refunds_status_check" CHECK ("refunds"."status" in ('pending', 'completed', 'rejected', 'failed')),
	CONSTRAINT "refunds_refundMethod_check" CHECK ("refunds"."refund_method" in ('cash', 'check', 'external_terminal')),
	CONSTRAINT "refunds_reference_length_check" CHECK (char_length("refunds"."reference") between 1 and 200),
	CONSTRAINT "refunds_external_result_length_check" CHECK (char_length("refunds"."external_result") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "sales_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"product_name" text NOT NULL,
	"variant_name" text NOT NULL,
	"description" text,
	"sold_quantity" numeric NOT NULL,
	"returned_quantity" numeric NOT NULL,
	"unit_price" numeric(19, 6) NOT NULL,
	"discount" numeric(19, 6) NOT NULL,
	"tax_rate" numeric(9, 6) NOT NULL,
	"tax_amount" numeric(19, 6) NOT NULL,
	"line_total" numeric(19, 6) NOT NULL,
	CONSTRAINT "sales_return_lines_quantity_check" CHECK ("sales_return_lines"."returned_quantity" > 0),
	CONSTRAINT "sales_return_lines_must_not_exceed_sold_check" CHECK ("sales_return_lines"."returned_quantity" <= "sales_return_lines"."sold_quantity")
);
--> statement-breakpoint
CREATE TABLE "sales_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"sale_number" bigserial NOT NULL,
	"employee_user_id" uuid NOT NULL,
	"shift_id" uuid,
	"status" text DEFAULT 'requested' NOT NULL,
	"reason" text NOT NULL,
	"disposition" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"manager_user_id" uuid,
	"manager_approved_at" timestamp with time zone,
	"currency_code" text NOT NULL,
	"currency_scale" smallint NOT NULL,
	CONSTRAINT "sales_returns_status_check" CHECK ("sales_returns"."status" in ('requested', 'completed', 'rejected', 'pending-sync')),
	CONSTRAINT "sales_returns_reason_length_check" CHECK (char_length("sales_returns"."reason") between 1 and 200),
	CONSTRAINT "sales_returns_disposition_check" CHECK ("sales_returns"."disposition" IS NULL OR "sales_returns"."disposition" in ('restock', 'damaged', 'unsellable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sales_returns_id_tenant_unique" ON "sales_returns" USING btree ("id","tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_id_tenant_unique" ON "sale_lines" USING btree ("id","tenant_id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_return_fk" FOREIGN KEY ("return_id","tenant_id") REFERENCES "public"."sales_returns"("id","tenant_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_sale_fk" FOREIGN KEY ("sale_id","tenant_id") REFERENCES "public"."sales"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_return_fk" FOREIGN KEY ("return_id","tenant_id") REFERENCES "public"."sales_returns"("id","tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_return_lines" ADD CONSTRAINT "sales_return_lines_sale_line_fk" FOREIGN KEY ("tenant_id","sale_line_id") REFERENCES "public"."sale_lines"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_employee_membership_fk" FOREIGN KEY ("tenant_id","employee_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_sale_fk" FOREIGN KEY ("sale_id","tenant_id") REFERENCES "public"."sales"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refunds_tenant_idx" ON "refunds" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "refunds_tenant_return_idx" ON "refunds" USING btree ("tenant_id","return_id");--> statement-breakpoint
CREATE INDEX "refunds_tenant_sale_idx" ON "refunds" USING btree ("tenant_id","sale_id");--> statement-breakpoint
CREATE INDEX "sales_return_lines_return_idx" ON "sales_return_lines" USING btree ("tenant_id","return_id");--> statement-breakpoint
CREATE INDEX "sales_return_lines_sale_line_idx" ON "sales_return_lines" USING btree ("tenant_id","sale_line_id");--> statement-breakpoint
CREATE INDEX "sales_returns_tenant_idx" ON "sales_returns" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "sales_returns_store_sale_idx" ON "sales_returns" USING btree ("tenant_id","store_id","sale_id");