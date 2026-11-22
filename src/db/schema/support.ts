import { pgTable, text, uuid, timestamp, boolean, jsonb, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants } from "./tenants";
import { stores } from "./stores";

/**
 * Internal support users. These are SEPARATE from merchant users (auth.users).
 * They are provisioned through a separate process (not self-registration).
 * The application role (pos_app) has no direct access to this table's
 * underlying credentials; access is through SECURITY DEFINER functions.
 */
export const supportUsers = pgTable(
  "support_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    displayName: text("display_name"),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("support"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("support_users_email_idx").on(table.email),
    index("support_users_active_idx").on(table.active),
  ],
);

/**
 * Support sessions. Separate from merchant sessions.
 * Each session is bound to a support user and optionally a target tenant.
 */
export const supportSessions = pgTable(
  "support_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supportUserId: uuid("support_user_id")
      .notNull()
      .references(() => supportUsers.id),
    targetTenantId: uuid("target_tenant_id").references(() => tenants.id),
    reason: text("reason").notNull(),
    caseReference: text("case_reference"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => supportUsers.id),
    impersonation: boolean("impersonation").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("support_sessions_user_idx").on(table.supportUserId),
    index("support_sessions_tenant_idx").on(table.targetTenantId),
    index("support_sessions_expires_idx").on(table.expiresAt),
  ],
);

export type SupportUser = typeof supportUsers.$inferSelect;
export type SupportSession = typeof supportSessions.$inferSelect;