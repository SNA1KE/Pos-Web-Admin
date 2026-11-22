-- Migration: 0016_store_settings
-- Creates store_settings table for store configuration and business profile
-- References: DECISIONS.md §CAT-01 §2 (money storage), §SALE-01 (§3 checkout settings)
--           ARCHITECTURE.md §Tenant Model (tenant_id + RLS)
--           OPEN-DECISIONS.md #5 (tax/currency precision not resolved)
--
-- Rules:
-- - One row per store (unique composite on storeId + tenantId)
-- - All fields optional except tenantId + storeId
-- - currency_code: ISO-4217 three-letter code, validated by app logic
-- - currency_scale: 0-4, determines minor unit precision
-- - tax_rate: 0.0-1.0 decimal fraction; 0 = no tax explicit
-- - tax_inclusive: boolean, when true prices include tax
-- - tax_rounding: only 'half_up' implemented
-- - locale: BCP-47 display locale (e.g. "en-US", "de-DE")
-- - timezone: IANA time zone (e.g. "America/New_York", "Europe/Paris")
-- - country: ISO 3166-1 alpha-2 (e.g. "US", "DE")
-- - active: boolean, deactivated store accepts no new sales
-- - Soft delete via deleted_at; app role never granted DELETE
--
-- RLS: Applied via custom migration 0001_rls.sql pattern;
--      policies enforce pos.current_tenant_id() = tenant_id

-- Create store_settings table
CREATE TABLE "store_settings" (
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"business_name" text,
	"legal_name" text,
	"address" text,
	"country" text,
	"timezone" text,
	"locale" text,
	"currency_code" text,
	"currency_scale" smallint DEFAULT 2 NOT NULL,
	"tax_rate" numeric(5, 4) DEFAULT '0' NOT NULL,
	"tax_inclusive" boolean DEFAULT false NOT NULL,
	"tax_rounding" text DEFAULT 'half_up' NOT NULL,
	"phone" text,
	"email" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);

-- Composite primary key via unique index (no serial/id needed - tenant + store)
-- This enforces one settings row per store

-- Foreign key to tenants (not FORCEd on tenants like the migration pattern)
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_tenant_id_tenants_id_fk"
	FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;

-- Foreign key to stores (composite with tenant)
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_store_id_tenant_fk"
	FOREIGN KEY ("store_id", "tenant_id") REFERENCES "public"."stores"("id", "tenant_id") ON DELETE cascade ON UPDATE no action;

-- Unique index: one settings row per (tenant_id, store_id)
CREATE UNIQUE INDEX "store_settings_tenant_store_unique" ON "store_settings" USING btree ("tenant_id","store_id");

-- Index for tenant-scoped queries
CREATE INDEX "store_settings_tenant_id_idx" ON "store_settings" USING btree ("tenant_id");

-- Check constraints
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_currency_scale_check"
	CHECK ("currency_scale" between 0 and 4);
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_tax_rate_check"
	CHECK ("tax_rate" >= 0 and "tax_rate" <= 1);
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_tax_rounding_check"
	CHECK ("tax_rounding" in ('half_up'));
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_active_check"
	CHECK ("active" in (true, false));

-- Comment: Store settings are tenant-scoped and retrieved via
--          pos.current_tenant_id() GUC from Tier 2 security.
--          Application validates store ownership before writing.