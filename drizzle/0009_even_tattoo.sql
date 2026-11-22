CREATE TABLE "sale_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"product_name" text NOT NULL,
	"variant_name" text NOT NULL,
	"description" text,
	"quantity" numeric NOT NULL,
	"unit_price" numeric(19, 6) NOT NULL,
	"discount" numeric(19, 6) NOT NULL,
	"subtotal" numeric(19, 6) NOT NULL,
	"tax_rate" numeric(9, 6) NOT NULL,
	"tax_amount" numeric(19, 6) NOT NULL,
	"line_total" numeric(19, 6) NOT NULL,
	CONSTRAINT "sale_lines_number_check" CHECK ("sale_lines"."line_number" > 0),
	CONSTRAINT "sale_lines_quantity_check" CHECK ("sale_lines"."quantity" > 0 and "sale_lines"."unit_price" >= 0 and "sale_lines"."discount" >= 0
          and "sale_lines"."subtotal" >= 0 and "sale_lines"."tax_amount" >= 0 and "sale_lines"."line_total" >= 0),
	CONSTRAINT "sale_lines_tax_rate_check" CHECK ("sale_lines"."tax_rate" >= 0 and "sale_lines"."tax_rate" <= 1),
	CONSTRAINT "sale_lines_total_equation_check" CHECK ("sale_lines"."line_total" = "sale_lines"."subtotal" + "sale_lines"."tax_amount")
);
--> statement-breakpoint
CREATE TABLE "sale_tenders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"tender_type" text NOT NULL,
	"amount" numeric(19, 6) NOT NULL,
	"reference" text,
	"external_result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_tenders_type_check" CHECK ("sale_tenders"."tender_type" in ('cash', 'check', 'external_terminal')),
	CONSTRAINT "sale_tenders_amount_check" CHECK ("sale_tenders"."amount" > 0),
	CONSTRAINT "sale_tenders_reference_check" CHECK (("sale_tenders"."reference" is null or char_length("sale_tenders"."reference") between 1 and 200)
          and ("sale_tenders"."external_result" is null or char_length("sale_tenders"."external_result") between 1 and 2000)),
	CONSTRAINT "sale_tenders_required_reference_check" CHECK (("sale_tenders"."tender_type" = 'cash')
          or ("sale_tenders"."tender_type" = 'check' and "sale_tenders"."reference" is not null)
          or ("sale_tenders"."tender_type" = 'external_terminal'
              and ("sale_tenders"."reference" is not null or "sale_tenders"."external_result" is not null)))
);
--> statement-breakpoint
CREATE TABLE "sales" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sale_number" bigserial NOT NULL,
	"store_id" uuid NOT NULL,
	"employee_user_id" uuid NOT NULL,
	"device_id" uuid,
	"status" text DEFAULT 'completed' NOT NULL,
	"currency_code" text NOT NULL,
	"currency_scale" smallint NOT NULL,
	"tax_rate" numeric(9, 6) NOT NULL,
	"tax_inclusive" boolean NOT NULL,
	"tax_rounding" text NOT NULL,
	"subtotal" numeric(19, 6) NOT NULL,
	"discount_total" numeric(19, 6) NOT NULL,
	"tax_total" numeric(19, 6) NOT NULL,
	"total" numeric(19, 6) NOT NULL,
	"tenders_total" numeric(19, 6) NOT NULL,
	"change_total" numeric(19, 6) NOT NULL,
	"client_sale_id" uuid NOT NULL,
	"request_fingerprint" text NOT NULL,
	"client_created_at" timestamp with time zone NOT NULL,
	"server_created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_status_check" CHECK ("sales"."status" in ('completed')),
	CONSTRAINT "sales_currency_code_check" CHECK ("sales"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "sales_currency_scale_check" CHECK ("sales"."currency_scale" between 0 and 4),
	CONSTRAINT "sales_tax_rate_check" CHECK ("sales"."tax_rate" >= 0 and "sales"."tax_rate" <= 1),
	CONSTRAINT "sales_tax_rounding_check" CHECK ("sales"."tax_rounding" in ('half_up')),
	CONSTRAINT "sales_money_nonnegative_check" CHECK ("sales"."subtotal" >= 0 and "sales"."discount_total" >= 0 and "sales"."tax_total" >= 0
          and "sales"."total" >= 0 and "sales"."tenders_total" >= 0 and "sales"."change_total" >= 0),
	CONSTRAINT "sales_total_equation_check" CHECK ("sales"."total" = "sales"."subtotal" + "sales"."tax_total"),
	CONSTRAINT "sales_tender_equation_check" CHECK ("sales"."tenders_total" = "sales"."total" + "sales"."change_total"),
	CONSTRAINT "sales_request_fingerprint_check" CHECK ("sales"."request_fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
-- Composite FKs below reference this unique key, so it must exist before the ALTERs.
CREATE UNIQUE INDEX "sales_id_tenant_unique" ON "sales" USING btree ("id","tenant_id");--> statement-breakpoint
CREATE TABLE "store_checkout_settings" (
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"currency_code" text NOT NULL,
	"currency_scale" smallint NOT NULL,
	"tax_rate" numeric(9, 6) NOT NULL,
	"tax_inclusive" boolean NOT NULL,
	"tax_rounding" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_checkout_settings_currency_code_check" CHECK ("store_checkout_settings"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "store_checkout_settings_scale_check" CHECK ("store_checkout_settings"."currency_scale" between 0 and 4),
	CONSTRAINT "store_checkout_settings_tax_rate_check" CHECK ("store_checkout_settings"."tax_rate" >= 0 and "store_checkout_settings"."tax_rate" <= 1),
	CONSTRAINT "store_checkout_settings_rounding_check" CHECK ("store_checkout_settings"."tax_rounding" in ('half_up'))
);
--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "sale_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_sale_tenant_fk" FOREIGN KEY ("sale_id","tenant_id") REFERENCES "public"."sales"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_product_tenant_fk" FOREIGN KEY ("product_id","tenant_id") REFERENCES "public"."products"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_variant_tenant_fk" FOREIGN KEY ("variant_id","tenant_id") REFERENCES "public"."product_variants"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_tenders" ADD CONSTRAINT "sale_tenders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_tenders" ADD CONSTRAINT "sale_tenders_sale_tenant_fk" FOREIGN KEY ("sale_id","tenant_id") REFERENCES "public"."sales"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_employee_membership_fk" FOREIGN KEY ("tenant_id","employee_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_checkout_settings" ADD CONSTRAINT "store_checkout_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_checkout_settings" ADD CONSTRAINT "store_checkout_settings_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_tenant_sale_line_unique" ON "sale_lines" USING btree ("tenant_id","sale_id","line_number");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_tenant_sale_variant_unique" ON "sale_lines" USING btree ("tenant_id","sale_id","variant_id");--> statement-breakpoint
CREATE INDEX "sale_lines_tenant_sale_idx" ON "sale_lines" USING btree ("tenant_id","sale_id");--> statement-breakpoint
CREATE INDEX "sale_tenders_tenant_sale_idx" ON "sale_tenders" USING btree ("tenant_id","sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_tenant_client_sale_unique" ON "sales" USING btree ("tenant_id","client_sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_sale_number_unique" ON "sales" USING btree ("sale_number");--> statement-breakpoint
CREATE INDEX "sales_tenant_store_time_idx" ON "sales" USING btree ("tenant_id","store_id","server_created_at");--> statement-breakpoint
CREATE INDEX "sales_tenant_time_idx" ON "sales" USING btree ("tenant_id","server_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_checkout_settings_tenant_store_unique" ON "store_checkout_settings" USING btree ("tenant_id","store_id");--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_sale_tenant_fk" FOREIGN KEY ("sale_id","tenant_id") REFERENCES "public"."sales"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_tenant_sale_variant_unique" ON "inventory_movements" USING btree ("tenant_id","sale_id","variant_id") WHERE "inventory_movements"."sale_id" is not null;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_single_source_check" CHECK ((("inventory_movements"."adjustment_id" is not null)::int + ("inventory_movements"."sale_id" is not null)::int) = 1);