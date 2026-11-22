import {
  check,
  foreignKey,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { stores } from "./stores";
import { tenants } from "./tenants";

/**
 * Authentication tables.
 *
 * These live in a dedicated `auth` schema that `pos_app` has **no** privileges on.
 * The runtime can only reach them through the `SECURITY DEFINER` functions created
 * in `drizzle/0003_auth_functions.sql`, which pin `search_path` and are the single
 * reviewed access path. That is deliberate: if the application role could read
 * `auth.sessions` directly, it could enumerate live session hashes and self-issue a
 * tenant context, which would make the Tier 2 tenant context meaningless.
 *
 * Identity model (v1): a user is a global identity; access to a tenant is granted by
 * an active row in `memberships`. Login resolves exactly one active membership, so
 * there is no tenant switching yet (recorded as a deliberate non-goal).
 */

export const authSchema = pgSchema("auth");

export const users = authSchema.table(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Normalized (trimmed + lowercased) at the application boundary. Never display form. */
    email: text("email").notNull(),
    /** Operator-facing name. Existing accounts may legitimately have no name yet. */
    displayName: text("display_name"),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const employees = users;

export const memberships = authSchema.table(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: text("role").notNull(),
    /**
     * Argon2id hash of the 4-8 digit terminal PIN. Null means no PIN has been set;
     * the plaintext PIN is never stored, logged or returned by any API.
     */
    pinHash: text("pin_hash"),
    pinUpdatedAt: timestamp("pin_updated_at", { withTimezone: true }),
    pinFailedAttempts: integer("pin_failed_attempts").notNull().default(0),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("memberships_tenant_user_unique").on(table.tenantId, table.userId),
    index("memberships_user_idx").on(table.userId),
    check("memberships_role_check", sql`${table.role} in ('owner', 'manager', 'cashier')`),
    check(
      "memberships_pin_attempts_check",
      sql`${table.pinFailedAttempts} >= 0 and ${table.pinFailedAttempts} <= 100`,
    ),
  ],
);

/**
 * Explicit employee-to-store authorization. A membership grants access to the tenant;
 * this table narrows terminal operations to the stores the owner/manager assigned.
 * The database function layer is the only runtime path to these rows.
 */
export const employeeStores = authSchema.table(
  "employee_stores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    userId: uuid("user_id").notNull(),
    storeId: uuid("store_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdByUserId: uuid("created_by_user_id"),
  },
  (table) => [
    uniqueIndex("employee_stores_tenant_user_store_unique").on(
      table.tenantId,
      table.userId,
      table.storeId,
    ),
    index("employee_stores_user_idx").on(table.userId),
    index("employee_stores_store_idx").on(table.storeId),
    foreignKey({
      name: "employee_stores_membership_fk",
      columns: [table.tenantId, table.userId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "employee_stores_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
  ],
);

export const sessions = authSchema.table(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("sessions_user_idx").on(table.userId)],
);

/**
 * Refresh tokens are stored as SHA-256 hashes only. The raw token never reaches the
 * database, so a database disclosure does not yield usable credentials.
 *
 * Rotation state:
 *  - `rotated_at IS NULL`  -> current token
 *  - `rotated_at IS NOT NULL` and `grace_used_at IS NULL` and inside grace -> one
 *    bounded re-issue is permitted (lost-response path)
 *  - otherwise -> reuse; the session is revoked
 */
export const refreshTokens = authSchema.table(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    graceUsedAt: timestamp("grace_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("refresh_tokens_hash_unique").on(table.tokenHash),
    index("refresh_tokens_session_idx").on(table.sessionId),
  ],
);
