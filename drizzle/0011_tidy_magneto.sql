CREATE TABLE "auth"."employee_stores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE "auth"."employee_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	CONSTRAINT "employee_sessions_token_hash_format_check" CHECK ("auth"."employee_sessions"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "employee_sessions_expiry_check" CHECK ("auth"."employee_sessions"."expires_at" > "auth"."employee_sessions"."created_at")
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid,
	"actor_user_id" uuid,
	"actor_type" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_actor_type_check" CHECK ("audit_events"."actor_type" in ('web', 'employee', 'device', 'system')),
	CONSTRAINT "audit_events_action_check" CHECK ("audit_events"."action" ~ '^[a-z][a-z0-9_.]{2,79}$'),
	CONSTRAINT "audit_events_entity_type_check" CHECK (char_length("audit_events"."entity_type") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "shift_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "shift_events_type_check" CHECK ("shift_events"."event_type" in ('opened', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"employee_user_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"employee_session_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"currency_code" text NOT NULL,
	"currency_scale" smallint NOT NULL,
	"opening_float" numeric(19, 6) NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closing_counted_cash" numeric(19, 6),
	"expected_cash" numeric(19, 6),
	"variance" numeric(19, 6),
	"closed_by_user_id" uuid,
	"closing_note" text,
	CONSTRAINT "shifts_status_check" CHECK ("shifts"."status" in ('open', 'closed')),
	CONSTRAINT "shifts_currency_code_check" CHECK ("shifts"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "shifts_currency_scale_check" CHECK ("shifts"."currency_scale" between 0 and 4),
	CONSTRAINT "shifts_opening_float_check" CHECK ("shifts"."opening_float" >= 0 and "shifts"."opening_float" < 1000000000000),
	CONSTRAINT "shifts_closing_consistency_check" CHECK ((
        "shifts"."status" = 'open'
        and "shifts"."closed_at" is null
        and "shifts"."closing_counted_cash" is null
        and "shifts"."expected_cash" is null
        and "shifts"."variance" is null
        and "shifts"."closed_by_user_id" is null
      ) or (
        "shifts"."status" = 'closed'
        and "shifts"."closed_at" is not null
        and "shifts"."closing_counted_cash" is not null
        and "shifts"."closing_counted_cash" >= 0
        and "shifts"."expected_cash" is not null
        and "shifts"."expected_cash" >= 0
        and "shifts"."variance" is not null
        and "shifts"."closed_by_user_id" is not null
        and "shifts"."closed_at" >= "shifts"."opened_at"
      )),
	CONSTRAINT "shifts_closing_note_check" CHECK ("shifts"."closing_note" is null or char_length("shifts"."closing_note") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "auth"."memberships" ADD COLUMN "pin_hash" text;--> statement-breakpoint
ALTER TABLE "auth"."memberships" ADD COLUMN "pin_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth"."memberships" ADD COLUMN "pin_failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "auth"."memberships" ADD COLUMN "pin_locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth"."users" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "shift_id" uuid;--> statement-breakpoint
ALTER TABLE "auth"."employee_stores" ADD CONSTRAINT "employee_stores_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_stores" ADD CONSTRAINT "employee_stores_membership_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_stores" ADD CONSTRAINT "employee_stores_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_sessions" ADD CONSTRAINT "employee_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_sessions" ADD CONSTRAINT "employee_sessions_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "auth"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_sessions" ADD CONSTRAINT "employee_sessions_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "auth"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_sessions" ADD CONSTRAINT "employee_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth"."employee_sessions" ADD CONSTRAINT "employee_sessions_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_events" ADD CONSTRAINT "shift_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_events" ADD CONSTRAINT "shift_events_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_events" ADD CONSTRAINT "shift_events_actor_membership_fk" FOREIGN KEY ("tenant_id","actor_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_store_tenant_fk" FOREIGN KEY ("store_id","tenant_id") REFERENCES "public"."stores"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_employee_membership_fk" FOREIGN KEY ("tenant_id","employee_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_closer_membership_fk" FOREIGN KEY ("tenant_id","closed_by_user_id") REFERENCES "auth"."memberships"("tenant_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_employee_session_fk" FOREIGN KEY ("employee_session_id") REFERENCES "auth"."employee_sessions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_stores_tenant_user_store_unique" ON "auth"."employee_stores" USING btree ("tenant_id","user_id","store_id");--> statement-breakpoint
CREATE INDEX "employee_stores_user_idx" ON "auth"."employee_stores" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "employee_stores_store_idx" ON "auth"."employee_stores" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_sessions_token_hash_unique" ON "auth"."employee_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "employee_sessions_device_idx" ON "auth"."employee_sessions" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "employee_sessions_user_idx" ON "auth"."employee_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "audit_events_tenant_created_idx" ON "audit_events" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_tenant_entity_idx" ON "audit_events" USING btree ("tenant_id","entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shift_events_shift_type_unique" ON "shift_events" USING btree ("tenant_id","shift_id","event_type");--> statement-breakpoint
CREATE INDEX "shift_events_tenant_shift_idx" ON "shift_events" USING btree ("tenant_id","shift_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_id_tenant_unique" ON "shifts" USING btree ("id","tenant_id");--> statement-breakpoint
ALTER TABLE "shift_events" ADD CONSTRAINT "shift_events_shift_tenant_fk" FOREIGN KEY ("shift_id","tenant_id") REFERENCES "public"."shifts"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_open_per_employee_store" ON "shifts" USING btree ("tenant_id","store_id","employee_user_id") WHERE "shifts"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_open_per_device" ON "shifts" USING btree ("tenant_id","device_id") WHERE "shifts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "shifts_tenant_store_opened_idx" ON "shifts" USING btree ("tenant_id","store_id","opened_at");--> statement-breakpoint
CREATE INDEX "shifts_tenant_employee_idx" ON "shifts" USING btree ("tenant_id","employee_user_id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_shift_tenant_fk" FOREIGN KEY ("shift_id","tenant_id") REFERENCES "public"."shifts"("id","tenant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_tenant_shift_idx" ON "sales" USING btree ("tenant_id","shift_id");--> statement-breakpoint
ALTER TABLE "auth"."memberships" ADD CONSTRAINT "memberships_pin_attempts_check" CHECK ("auth"."memberships"."pin_failed_attempts" >= 0 and "auth"."memberships"."pin_failed_attempts" <= 100);