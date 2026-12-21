import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { memberships } from "./auth";
import { inventoryTransfers } from "./inventory-transfers";
import { productVariants } from "./product-variants";
import { sales } from "./sales";
import { stores } from "./stores";
import { tenants } from "./tenants";

/**
 * INV-01 inventory foundations.
 *
 * Inventory quantity is deliberately **not** money. The columns are unconstrained
 * PostgreSQL `numeric` values transported as strings, so a variant can be sold by
 * weight/volume or another fractional unit without a universal 2- or 3-decimal
 * rounding rule. Financial precision remains a separate catalog concern.
 *
 * `inventory_movements` is the append-only ledger. Balances are a fast projection of
 * that ledger, updated under a row lock in the same transaction as the movement. A
 * correction is another movement; the application role receives no UPDATE/DELETE
 * privilege on the ledger.
 */

export const inventoryBalances = pgTable(
  "inventory_balances",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    /** Exact decimal string. Non-negative for manual stock operations. */
    quantity: numeric("quantity").notNull().default("0"),
    /** Per-store threshold; null means low-stock warnings are disabled. */
    lowStockThreshold: numeric("low_stock_threshold"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "inventory_balances_pkey",
      columns: [table.tenantId, table.storeId, table.variantId],
    }),
    index("inventory_balances_tenant_store_idx").on(table.tenantId, table.storeId),
    index("inventory_balances_tenant_variant_idx").on(table.tenantId, table.variantId),
    foreignKey({
      name: "inventory_balances_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_balances_variant_tenant_fk",
      columns: [table.variantId, table.tenantId],
      foreignColumns: [productVariants.id, productVariants.tenantId],
    }).onDelete("restrict"),
    check("inventory_balances_quantity_nonnegative_check", sql`${table.quantity} >= 0`),
    check(
      "inventory_balances_threshold_nonnegative_check",
      sql`${table.lowStockThreshold} is null or ${table.lowStockThreshold} >= 0`,
    ),
  ],
);

/**
 * Immutable request record used for idempotent adjustment retries.
 *
 * `request_fingerprint` is a SHA-256 of the normalized request. Reusing a client
 * request id with the same fingerprint returns the original result; reusing it with
 * different content is a conflict and changes nothing.
 */
export const inventoryAdjustments = pgTable(
  "inventory_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    clientRequestId: uuid("client_request_id").notNull(),
    requestFingerprint: text("request_fingerprint").notNull(),
    quantityDelta: numeric("quantity_delta").notNull(),
    lowStockThreshold: numeric("low_stock_threshold"),
    reason: text("reason").notNull(),
    reference: text("reference"),
    note: text("note"),
    actorUserId: uuid("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("inventory_adjustments_tenant_request_unique").on(
      table.tenantId,
      table.clientRequestId,
    ),
    uniqueIndex("inventory_adjustments_id_tenant_unique").on(table.id, table.tenantId),
    index("inventory_adjustments_tenant_store_idx").on(table.tenantId, table.storeId),
    index("inventory_adjustments_tenant_variant_idx").on(table.tenantId, table.variantId),
    foreignKey({
      name: "inventory_adjustments_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_adjustments_variant_tenant_fk",
      columns: [table.variantId, table.tenantId],
      foreignColumns: [productVariants.id, productVariants.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_adjustments_actor_membership_fk",
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    check("inventory_adjustments_delta_nonzero_check", sql`${table.quantityDelta} <> 0`),
    check(
      "inventory_adjustments_threshold_nonnegative_check",
      sql`${table.lowStockThreshold} is null or ${table.lowStockThreshold} >= 0`,
    ),
    check(
      "inventory_adjustments_request_fingerprint_check",
      sql`${table.requestFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "inventory_adjustments_reason_length_check",
      sql`char_length(${table.reason}) between 1 and 200`,
    ),
    check(
      "inventory_adjustments_reference_length_check",
      sql`${table.reference} is null or char_length(${table.reference}) between 1 and 100`,
    ),
    check(
      "inventory_adjustments_note_length_check",
      sql`${table.note} is null or char_length(${table.note}) between 1 and 1000`,
    ),
  ],
);

/** Append-only stock ledger. One adjustment produces one movement. */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    /** Exactly one of adjustment / sale / return / transfer identifies the movement source. */
    adjustmentId: uuid("adjustment_id"),
    saleId: uuid("sale_id"),
    /** FK to sales_returns lives in migration 0020; declaring it here would be circular. */
    returnId: uuid("return_id"),
    transferId: uuid("transfer_id"),
    quantityDelta: numeric("quantity_delta").notNull(),
    quantityBefore: numeric("quantity_before").notNull(),
    quantityAfter: numeric("quantity_after").notNull(),
    reason: text("reason").notNull(),
    reference: text("reference"),
    note: text("note"),
    actorUserId: uuid("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("inventory_movements_tenant_adjustment_unique")
      .on(table.tenantId, table.adjustmentId)
      .where(sql`${table.adjustmentId} is not null`),
    uniqueIndex("inventory_movements_tenant_sale_variant_unique")
      .on(table.tenantId, table.saleId, table.variantId)
      .where(sql`${table.saleId} is not null`),
    uniqueIndex("inventory_movements_tenant_transfer_reason_unique")
      .on(table.tenantId, table.transferId, table.reason)
      .where(sql`${table.transferId} is not null`),
    index("inventory_movements_tenant_store_variant_time_idx").on(
      table.tenantId,
      table.storeId,
      table.variantId,
      table.createdAt,
    ),
    index("inventory_movements_tenant_store_time_idx").on(
      table.tenantId,
      table.storeId,
      table.createdAt,
    ),
    foreignKey({
      name: "inventory_movements_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_movements_variant_tenant_fk",
      columns: [table.variantId, table.tenantId],
      foreignColumns: [productVariants.id, productVariants.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_movements_adjustment_tenant_fk",
      columns: [table.adjustmentId, table.tenantId],
      foreignColumns: [inventoryAdjustments.id, inventoryAdjustments.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_movements_sale_tenant_fk",
      columns: [table.saleId, table.tenantId],
      foreignColumns: [sales.id, sales.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_movements_transfer_tenant_fk",
      columns: [table.transferId, table.tenantId],
      foreignColumns: [inventoryTransfers.id, inventoryTransfers.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_movements_actor_membership_fk",
      columns: [table.tenantId, table.actorUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    check("inventory_movements_delta_nonzero_check", sql`${table.quantityDelta} <> 0`),
    check(
      "inventory_movements_single_source_check",
      sql`num_nonnulls(${table.adjustmentId}, ${table.saleId}, ${table.returnId}, ${table.transferId}) = 1`,
    ),
    check(
      "inventory_movements_quantity_before_nonnegative_check",
      sql`${table.quantityBefore} >= 0`,
    ),
    check(
      "inventory_movements_quantity_after_nonnegative_check",
      sql`${table.quantityAfter} >= 0`,
    ),
    check(
      "inventory_movements_equation_check",
      sql`${table.quantityAfter} = ${table.quantityBefore} + ${table.quantityDelta}`,
    ),
    check(
      "inventory_movements_reason_length_check",
      sql`char_length(${table.reason}) between 1 and 200`,
    ),
    check(
      "inventory_movements_reference_length_check",
      sql`${table.reference} is null or char_length(${table.reference}) between 1 and 100`,
    ),
    check(
      "inventory_movements_note_length_check",
      sql`${table.note} is null or char_length(${table.note}) between 1 and 1000`,
    ),
  ],
);
