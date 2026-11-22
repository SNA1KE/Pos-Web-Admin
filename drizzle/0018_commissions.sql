-- Commission and tip tables (OPS-02)
CREATE TABLE IF NOT EXISTS "commission_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"store_id" uuid REFERENCES "stores"("id"),
	"employee_user_id" uuid,
	"name" text NOT NULL,
	"rule_type" text NOT NULL,
	"rate" numeric(9,6) NOT NULL,
	"currency_code" text NOT NULL,
	"active" boolean NOT NULL DEFAULT true,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);

CREATE TABLE IF NOT EXISTS "commission_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"store_id" uuid NOT NULL,
	"employee_user_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL REFERENCES "commission_rules"("id"),
	"rule_version" text NOT NULL,
	"base_amount" numeric(19,6) NOT NULL,
	"rate" numeric(9,6) NOT NULL,
	"commission_amount" numeric(19,6) NOT NULL,
	"currency_code" text NOT NULL,
	"status" text NOT NULL DEFAULT 'accrued',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"adjusted_by" uuid,
	"adjusted_at" timestamp with time zone,
	"adjustment_reason" text
);

CREATE TABLE IF NOT EXISTS "tip_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "tenants"("id"),
	"store_id" uuid NOT NULL,
	"employee_user_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"tender_id" uuid NOT NULL,
	"tip_amount" numeric(19,6) NOT NULL,
	"currency_code" text NOT NULL,
	"status" text NOT NULL DEFAULT 'recorded',
	"allocated_to" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"adjusted_by" uuid,
	"adjusted_at" timestamp with time zone,
	"adjustment_reason" text
);

CREATE INDEX IF NOT EXISTS "commission_rules_tenant_idx" ON "commission_rules" ("tenant_id");
CREATE INDEX IF NOT EXISTS "commission_rules_employee_idx" ON "commission_rules" ("employee_user_id");
CREATE INDEX IF NOT EXISTS "commission_rules_store_idx" ON "commission_rules" ("store_id");
CREATE INDEX IF NOT EXISTS "commission_records_tenant_idx" ON "commission_records" ("tenant_id");
CREATE INDEX IF NOT EXISTS "commission_records_employee_idx" ON "commission_records" ("employee_user_id");
CREATE INDEX IF NOT EXISTS "commission_records_sale_idx" ON "commission_records" ("sale_id");
CREATE INDEX IF NOT EXISTS "tip_records_tenant_idx" ON "tip_records" ("tenant_id");
CREATE INDEX IF NOT EXISTS "tip_records_employee_idx" ON "tip_records" ("employee_user_id");
CREATE INDEX IF NOT EXISTS "tip_records_sale_idx" ON "tip_records" ("sale_id");