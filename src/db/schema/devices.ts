import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { authSchema, memberships, users } from "./auth";
import { stores } from "./stores";
import { tenants } from "./tenants";

/**
 * Registered POS devices (SYNC-01).
 *
 * A device credential is an opaque bearer token. Only its SHA-256 hash is stored, so
 * a database disclosure does not yield a usable device token. The row binds the
 * device to exactly one tenant **and** one store; both are assigned by the database
 * from the authenticated merchant session, never from a mobile-supplied value.
 *
 * Like every other table in `auth`, `pos_app` has no table privileges. The runtime
 * reaches this table only through the `SECURITY DEFINER` functions in
 * `drizzle/0007_device_functions.sql`, which pin `search_path` and re-check role,
 * tenant and store on every call.
 */
export const devices = authSchema.table(
  "devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("devices_token_hash_unique").on(table.tokenHash),
    index("devices_tenant_id_idx").on(table.tenantId),
    index("devices_store_id_idx").on(table.storeId),
    check("devices_name_length_check", sql`char_length(${table.name}) between 1 and 100`),
    check(
      "devices_token_hash_format_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/**
 * Short-lived employee sessions on a device.
 *
 * PIN verification happens in Node with Argon2id. The resulting opaque session token
 * is stored here only as a SHA-256 hash. The session is bound to the membership, the
 * device, the tenant and the store, so it cannot be replayed on another terminal.
 * A sale may reference a session that has since expired/been revoked as long as the
 * sale's client timestamp falls inside the session's historical validity window.
 */
export const employeeSessions = authSchema.table(
  "employee_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    /** Offline sign-in pass (migration 0022); never accepted for live actions. */
    offlinePass: boolean("offline_pass").notNull().default(false),
  },
  (table) => [
    uniqueIndex("employee_sessions_token_hash_unique").on(table.tokenHash),
    index("employee_sessions_device_idx").on(table.deviceId),
    index("employee_sessions_user_idx").on(table.userId),
    foreignKey({
      name: "employee_sessions_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    check(
      "employee_sessions_token_hash_format_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check("employee_sessions_expiry_check", sql`${table.expiresAt} > ${table.createdAt}`),
  ],
);

export type DeviceRow = typeof devices.$inferSelect;
export type DeviceInsert = typeof devices.$inferInsert;
export type EmployeeSessionRow = typeof employeeSessions.$inferSelect;
export type EmployeeSessionInsert = typeof employeeSessions.$inferInsert;
