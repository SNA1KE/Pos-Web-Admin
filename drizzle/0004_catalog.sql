CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sync_position" bigint NOT NULL,
	"event_type" text NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_event_type_length_check" CHECK (char_length("outbox_events"."event_type") between 1 and 100),
	CONSTRAINT "outbox_events_aggregate_type_length_check" CHECK (char_length("outbox_events"."aggregate_type") between 1 and 100),
	CONSTRAINT "outbox_events_position_positive_check" CHECK ("outbox_events"."sync_position" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sku" text NOT NULL,
	"barcode" text,
	"selling_price" numeric(19, 6) NOT NULL,
	"cost" numeric(19, 6),
	"attributes" jsonb,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_name_length_check" CHECK (char_length("product_variants"."name") between 1 and 120),
	CONSTRAINT "product_variants_sku_length_check" CHECK (char_length("product_variants"."sku") between 1 and 64),
	CONSTRAINT "product_variants_barcode_length_check" CHECK ("product_variants"."barcode" is null or char_length("product_variants"."barcode") between 1 and 64),
	CONSTRAINT "product_variants_money_check" CHECK ("product_variants"."selling_price" >= 0 and ("product_variants"."cost" is null or "product_variants"."cost" >= 0))
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_name_length_check" CHECK (char_length("products"."name") between 1 and 200),
	CONSTRAINT "products_description_length_check" CHECK ("products"."description" is null or char_length("products"."description") <= 2000)
);
--> statement-breakpoint
-- Must precede product_variants' composite FK: PostgreSQL resolves the referenced
-- unique index when the constraint is added, and drizzle emits ALTERs before the
-- trailing index block. The snapshot is unaffected by this ordering.
CREATE UNIQUE INDEX "products_id_tenant_unique" ON "products" USING btree ("id","tenant_id");--> statement-breakpoint
CREATE TABLE "sync_counters" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"next_position" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_tenant_fk" FOREIGN KEY ("product_id","tenant_id") REFERENCES "public"."products"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_counters" ADD CONSTRAINT "sync_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_events_tenant_position_unique" ON "outbox_events" USING btree ("tenant_id","sync_position");--> statement-breakpoint
CREATE INDEX "outbox_events_tenant_created_idx" ON "outbox_events" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "product_variants_tenant_id_idx" ON "product_variants" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "product_variants_product_id_idx" ON "product_variants" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_tenant_sku_unique" ON "product_variants" USING btree ("tenant_id","sku") WHERE "product_variants"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_tenant_barcode_unique" ON "product_variants" USING btree ("tenant_id","barcode") WHERE "product_variants"."barcode" is not null and "product_variants"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "products_tenant_id_idx" ON "products" USING btree ("tenant_id");