import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { memberships } from "./auth";
import { employeeSessions } from "./devices";
import { stores } from "./stores";
import { tenants } from "./tenants";

/**
 * OPS-01 shifts and audit trail.
 *
 * Cash movements are deliberately limited to what the system can prove:
 *   expected cash = opening float + cash tenders - change.
 * There is no invented cash-in/cash-out or "cash sales" estimate.
 *
 * A shift is mutable only for its one-way open -> closed transition. Every transition
 * is also appended to `shift_events`; the web review view can therefore reconstruct
 * who opened/closed a drawer even if the mutable summary row is later read incorrectly.
 * `audit_events` is append-only for broader sensitive actions (employee changes, PIN
 * resets, employee sign-in, shift lifecycle).
 */

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    employeeUserId: uuid("employee_user_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    employeeSessionId: uuid("employee_session_id").notNull(),
    status: text("status").notNull().default("open"),
    currencyCode: text("currency_code").notNull(),
    currencyScale: smallint("currency_scale").notNull(),
    openingFloat: numeric("opening_float", { precision: 19, scale: 6 }).notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closingCountedCash: numeric("closing_counted_cash", { precision: 19, scale: 6 }),
    expectedCash: numeric("expected_cash", { precision: 19, scale: 6 }),
    variance: numeric("variance", { precision: 19, scale: 6 }),
    closedByUserId: uuid("closed_by_user_id"),
    closingNote: text("closing_note"),
    /** Opened on a till without internet and uploaded later (migration 0022). */
    openedOffline: boolean("opened_offline").notNull().default(false),
  },
  (table) => [
    uniqueIndex("shifts_id_tenant_unique").on(table.id, table.tenantId),
    // Narrow policy: one open drawer per employee/store and one per physical device.
    // Drawers opened offline are exempt: they are uploaded later and must never be refused.
    uniqueIndex("shifts_one_open_per_employee_store")
      .on(table.tenantId, table.storeId, table.employeeUserId)
      .where(sql`${table.status} = 'open' AND NOT ${table.openedOffline}`),
    uniqueIndex("shifts_one_open_per_device")
      .on(table.tenantId, table.deviceId)
      .where(sql`${table.status} = 'open' AND NOT ${table.openedOffline}`),
    index("shifts_tenant_store_opened_idx").on(
      table.tenantId,
      table.storeId,
      table.openedAt,
    ),
    index("shifts_tenant_employee_idx").on(table.tenantId, table.employeeUserId),
    foreignKey({
      name: "shifts_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shifts_employee_membership_fk",
      columns: [table.tenantId, table.employeeUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shifts_closer_membership_fk",
      columns: [table.tenantId, table.closedByUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shifts_employee_session_fk",
      columns: [table.employeeSessionId],
      foreignColumns: [employeeSessions.id],
    }).onDelete("restrict"),
    check("shifts_status_check", sql`${table.status} in ('open', 'closed')`),
    check("shifts_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
    check("shifts_currency_scale_check", sql`${table.currencyScale} between 0 and 4`),
    check(
      "shifts_opening_float_check",
      sql`${table.openingFloat} >= 0 and ${table.openingFloat} < 1000000000000`,
    ),
    check(
      "shifts_closing_consistency_check",
      sql`(
        ${table.status} = 'open'
        and ${table.closedAt} is null
        and ${table.closingCountedCash} is null
        and ${table.expectedCash} is null
        and ${table.variance} is null
        and ${table.closedByUserId} is null
      ) or (
        ${table.status} = 'closed'
        and ${table.closedAt} is not null
        and ${table.closingCountedCash} is not null
        and ${table.closingCountedCash} >= 0
        and ${table.expectedCash} is not null
        and ${table.expectedCash} >= 0
        and ${table.variance} is not null
        and ${table.closedByUserId} is not null
        and ${table.closedAt} >= ${table.openedAt}
      )`,
    ),
    check(
      "shifts_closing_note_check",
      sql`${table.closingNote} is null or char_length(${table.closingNote}) between 1 and 500`,
    ),
  ],
);

export const shiftEvents = pgTable(
  "shift_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    eventType: text("event_type").notNull(),
    actorUserId: uuid("actor_user_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
  },
  (table) => [
    uniqueIndex("shift_events_shift_type_unique").on(
      table.tenantId,
      table.shiftId,
      table.eventType,
    ),
    index("shift_events_tenant_shift_idx").on(table.tenantId, table.shiftId),
    foreignKey({
      name: "shift_events_shift_tenant_fk",
      columns: [table.shiftId, table.tenantId],
      foreignColumns: [shifts.id, shifts.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shift_events_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "shift_events_actor_membership_fk",
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    check("shift_events_type_check", sql`${table.eventType} in ('opened', 'closed')`),
  ],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id"),
    actorUserId: uuid("actor_user_id"),
    actorType: text("actor_type").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_events_tenant_created_idx").on(table.tenantId, table.createdAt),
    index("audit_events_tenant_entity_idx").on(
      table.tenantId,
      table.entityType,
      table.entityId,
    ),
    foreignKey({
      name: "audit_events_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    check("audit_events_actor_type_check", sql`${table.actorType} in ('web', 'employee', 'device', 'system')`),
    check("audit_events_action_check", sql`${table.action} ~ '^[a-z][a-z0-9_.]{2,79}$'`),
    check("audit_events_entity_type_check", sql`char_length(${table.entityType}) between 1 and 80`),
  ],
);

export type ShiftRow = typeof shifts.$inferSelect;
export type ShiftInsert = typeof shifts.$inferInsert;
export type ShiftEventRow = typeof shiftEvents.$inferSelect;
export type AuditEventRow = typeof auditEvents.$inferSelect;
