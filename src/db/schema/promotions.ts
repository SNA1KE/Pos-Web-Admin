import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { customers } from "./customers";
import { productVariants } from "./product-variants";
import { products } from "./products";
import { stores } from "./stores";
import { tenants } from "./tenants";

export const promotions = pgTable(
  "promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type").notNull(), // 'percentage', 'fixed_amount'
    discountValue: numeric("discount_value", { precision: 19, scale: 6 }).notNull(),
    scope: text("scope").notNull(), // 'order', 'line', 'product', 'category'
    productId: uuid("product_id").references(() => products.id),
    variantId: uuid("variant_id").references(() => productVariants.id),
    code: text("code"), // for promotion codes/coupons
    minimumPurchase: numeric("minimum_purchase", { precision: 19, scale: 6 }),
    usageLimit: integer("usage_limit"), // total redemptions allowed
    usageLimitPerCustomer: integer("usage_limit_per_customer"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    priority: integer("priority").notNull().default(0),
    stackable: boolean("stackable").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at"),
    createdBy: uuid("created_by"),
  },
  (table) => [
    index("promotions_tenant_idx").on(table.tenantId),
    index("promotions_tenant_active_idx").on(table.tenantId, table.active),
    index("promotions_tenant_code_idx").on(table.tenantId, table.code),
    index("promotions_tenant_dates_idx").on(table.tenantId, table.startsAt, table.endsAt),
    check("promotions_type_check", sql`${table.type} in ('percentage', 'fixed_amount')`),
    check("promotions_scope_check", sql`${table.scope} in ('order', 'line', 'product', 'category')`),
    check(
      "promotions_discount_percentage_check",
      sql`${table.type} != 'percentage' OR (${table.discountValue} >= 0 AND ${table.discountValue} <= 100)`,
    ),
    check("promotions_discount_positive_check", sql`${table.discountValue} >= 0`),
    check("promotions_dates_check", sql`${table.endsAt} IS NULL OR ${table.endsAt} >= ${table.startsAt}`),
    check("promotions_priority_check", sql`${table.priority} >= 0`),
  ],
);

export const promotionUsage = pgTable(
  "promotion_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id),
    customerId: uuid("customer_id").references(() => customers.id),
    saleId: uuid("sale_id").notNull(),
    discountAmount: numeric("discount_amount", { precision: 19, scale: 6 }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("promotion_usage_tenant_idx").on(table.tenantId),
    index("promotion_usage_promotion_idx").on(table.promotionId),
    index("promotion_usage_customer_idx").on(table.customerId),
    index("promotion_usage_sale_idx").on(table.saleId),
    index("promotion_usage_tenant_promo_idx").on(table.tenantId, table.promotionId),
  ],
);