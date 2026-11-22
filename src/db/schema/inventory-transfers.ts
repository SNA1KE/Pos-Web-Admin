import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { memberships } from "./auth";
import { productVariants } from "./product-variants";
import { stores } from "./stores";
import { tenants } from "./tenants";

export const inventoryTransfers = pgTable(
  "inventory_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    fromStoreId: uuid("from_store_id").notNull(),
    toStoreId: uuid("to_store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    quantity: numeric("quantity").notNull(),
    status: text("status").notNull().default("draft"), // 'draft', 'dispatched', 'received', 'cancelled'
    reference: text("reference"),
    reason: text("reason"),
    note: text("note"),
    initiatedBy: uuid("initiated_by").notNull(),
    dispatchedBy: uuid("dispatched_by"),
    receivedBy: uuid("received_by"),
    cancelledBy: uuid("cancelled_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    idempotencyKey: uuid("idempotency_key"),
  },
  (table) => [
    index("inventory_transfers_tenant_idx").on(table.tenantId),
    index("inventory_transfers_tenant_from_store_idx").on(table.tenantId, table.fromStoreId),
    index("inventory_transfers_tenant_to_store_idx").on(table.tenantId, table.toStoreId),
    index("inventory_transfers_tenant_status_idx").on(table.tenantId, table.status),
    index("inventory_transfers_idempotency_idx").on(table.tenantId, table.idempotencyKey),
    foreignKey({
      name: "inventory_transfers_from_store_tenant_fk",
      columns: [table.fromStoreId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_transfers_to_store_tenant_fk",
      columns: [table.toStoreId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_transfers_variant_tenant_fk",
      columns: [table.variantId, table.tenantId],
      foreignColumns: [productVariants.id, productVariants.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_transfers_initiated_by_fk",
      columns: [table.tenantId, table.initiatedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    check("inventory_transfers_different_stores_check", sql`${table.fromStoreId} <> ${table.toStoreId}`),
    check("inventory_transfers_quantity_positive_check", sql`${table.quantity} > 0`),
    check(
      "inventory_transfers_status_check",
      sql`${table.status} in ('draft', 'dispatched', 'received', 'cancelled')`,
    ),
  ],
);