import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { products } from "./products";
import { tenants } from "./tenants";

/**
 * Sellable variant (SKU) of a parent product.
 *
 * Money is `numeric`, transported as a string. Six fractional digits is a storage
 * superset of every current ISO 4217 exponent and deliberately does not assume two
 * (or three) decimals. Per-currency display precision and rounding remain an open
 * product decision (OPEN-DECISIONS #5) and are not encoded here.
 *
 * SKU/barcode uniqueness is per tenant and applies only to non-archived rows, so a
 * merchant can reuse a code after archiving while history keeps its own value.
 * Sales reference `variant_id`, never the SKU string.
 */
export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    productId: uuid("product_id").notNull(),
    name: text("name").notNull(),
    sku: text("sku").notNull(),
    barcode: text("barcode"),
    /** Exact decimal stored as a string by the driver; never a float. */
    sellingPrice: numeric("selling_price", { precision: 19, scale: 6 }).notNull(),
    cost: numeric("cost", { precision: 19, scale: 6 }),
    /** Free-form matrix attributes, e.g. {"size":"L","colour":"blue"}. */
    attributes: jsonb("attributes").$type<Record<string, string>>(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("product_variants_tenant_id_idx").on(table.tenantId),
    index("product_variants_product_id_idx").on(table.productId),
    // Required by tenant-aware composite foreign keys from inventory rows.
    uniqueIndex("product_variants_id_tenant_unique").on(table.id, table.tenantId),
    uniqueIndex("product_variants_tenant_sku_unique")
      .on(table.tenantId, table.sku)
      .where(sql`${table.archivedAt} is null`),
    uniqueIndex("product_variants_tenant_barcode_unique")
      .on(table.tenantId, table.barcode)
      .where(sql`${table.barcode} is not null and ${table.archivedAt} is null`),
    // Tenant-aware: the pair must match the parent product's own tenant, so a
    // cross-tenant link is rejected by the database even if both rows pass RLS.
    foreignKey({
      name: "product_variants_product_tenant_fk",
      columns: [table.productId, table.tenantId],
      foreignColumns: [products.id, products.tenantId],
    }).onDelete("restrict"),
    check("product_variants_name_length_check", sql`char_length(${table.name}) between 1 and 120`),
    check("product_variants_sku_length_check", sql`char_length(${table.sku}) between 1 and 64`),
    check(
      "product_variants_barcode_length_check",
      sql`${table.barcode} is null or char_length(${table.barcode}) between 1 and 64`,
    ),
    check(
      "product_variants_money_check",
      sql`${table.sellingPrice} >= 0 and (${table.cost} is null or ${table.cost} >= 0)`,
    ),
  ],
);
