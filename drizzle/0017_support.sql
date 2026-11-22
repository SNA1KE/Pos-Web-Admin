-- Support tables (OPS-01 internal support portal)
CREATE TABLE IF NOT EXISTS "support_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"password_hash" text NOT NULL,
	"role" text NOT NULL DEFAULT 'support',
	"active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "support_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"support_user_id" uuid NOT NULL REFERENCES "support_users"("id"),
	"target_tenant_id" uuid REFERENCES "tenants"("id"),
	"reason" text NOT NULL,
	"case_reference" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid REFERENCES "support_users"("id"),
	"impersonation" boolean NOT NULL DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "support_users_email_idx" ON "support_users" ("email");
CREATE INDEX IF NOT EXISTS "support_users_active_idx" ON "support_users" ("active");
CREATE INDEX IF NOT EXISTS "support_sessions_user_idx" ON "support_sessions" ("support_user_id");
CREATE INDEX IF NOT EXISTS "support_sessions_tenant_idx" ON "support_sessions" ("target_tenant_id");
CREATE INDEX IF NOT EXISTS "support_sessions_expires_idx" ON "support_sessions" ("expires_at");