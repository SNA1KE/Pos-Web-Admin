import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { memberships } from "./auth";
import { productVariants } from "./product-variants";
import { stores } from "./stores";
import { tenants } from "./tenants";

/** INV-02 store-to-store transfers. pos_app may insert, and may update closing columns only. */
export const inventoryTransfers = pgTable(
  "inventory_transfers",
  {
    /** Client-generated, so a retried request cannot send the stock twice. */
    id: uuid("id").primaryKey(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    fromStoreId: uuid("from_store_id").notNull(),
    toStoreId: uuid("to_store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    quantity: numeric("quantity").notNull(),
    status: text("status").notNull().default("in_transit"),
    note: text("note"),
    sentBy: uuid("sent_by").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("inventory_transfers_id_tenant_unique").on(table.id, table.tenantId),
    index("inventory_transfers_tenant_time_idx").on(table.tenantId, table.sentAt),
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
      name: "inventory_transfers_sent_by_fk",
      columns: [table.tenantId, table.sentBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "inventory_transfers_closed_by_fk",
      columns: [table.tenantId, table.closedBy],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    check(
      "inventory_transfers_different_stores_check",
      sql`${table.fromStoreId} <> ${table.toStoreId}`,
    ),
    check("inventory_transfers_quantity_positive_check", sql`${table.quantity} > 0`),
    check(
      "inventory_transfers_status_check",
      sql`${table.status} in ('in_transit', 'received', 'cancelled')`,
    ),
    check(
      "inventory_transfers_closed_check",
      sql`(${table.status} = 'in_transit') = (${table.closedAt} IS NULL) AND (${table.closedAt} IS NULL) = (${table.closedBy} IS NULL)`,
    ),
    check(
      "inventory_transfers_note_length_check",
      sql`${table.note} IS NULL OR char_length(${table.note}) between 1 and 1000`,
    ),
  ],
);
