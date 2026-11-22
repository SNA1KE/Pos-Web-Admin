import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { memberships } from "./auth";
import { customers } from "./customers";
import { productVariants } from "./product-variants";
import { products } from "./products";
import { stores } from "./stores";
import { tenants } from "./tenants";

export const sales = pgTable("sales", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  saleNumber: bigserial("sale_number", { mode: "number" }).notNull(),
  storeId: uuid("store_id").notNull(),
  employeeUserId: uuid("employee_user_id").notNull(),
  deviceId: uuid("device_id"),
  shiftId: uuid("shift_id"),
  customerId: uuid("customer_id").references(() => customers.id), // walk-in if null
  status: text("status").notNull().default("completed"),
  currencyCode: text("currency_code").notNull(),
  currencyScale: smallint("currency_scale").notNull(),
  taxRate: numeric("tax_rate", { precision: 9, scale: 6 }).notNull(),
  taxInclusive: boolean("tax_inclusive").notNull(),
  taxRounding: text("tax_rounding").notNull(),
  subtotal: numeric("subtotal", { precision: 19, scale: 6 }).notNull(),
  discountTotal: numeric("discount_total", { precision: 19, scale: 6 }).notNull(),
  taxTotal: numeric("tax_total", { precision: 19, scale: 6 }).notNull(),
  total: numeric("total", { precision: 19, scale: 6 }).notNull(),
  tendersTotal: numeric("tenders_total", { precision: 19, scale: 6 }).notNull(),
  changeTotal: numeric("change_total", { precision: 19, scale: 6 }).notNull(),
  loyaltyPointsEarned: integer("loyalty_points_earned").default(0),
  loyaltyPointsRedeemed: integer("loyalty_points_redeemed").default(0),
  loyaltyRedemptionAmount: numeric("loyalty_redemption_amount", { precision: 19, scale: 6 }).default("0"),
  clientSaleId: uuid("client_sale_id").notNull(),
  requestFingerprint: text("request_fingerprint").notNull(),
  clientCreatedAt: timestamp("client_created_at", { withTimezone: true }).notNull(),
  serverCreatedAt: timestamp("server_created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const saleLines = pgTable("sale_lines", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  saleId: uuid("sale_id").notNull(),
  lineNumber: integer("line_number").notNull(),
  productId: uuid("product_id").notNull(),
  variantId: uuid("variant_id").notNull(),
  sku: text("sku").notNull(),
  productName: text("product_name").notNull(),
  variantName: text("variant_name").notNull(),
  description: text("description"),
  quantity: numeric("quantity").notNull(),
  unitPrice: numeric("unit_price", { precision: 19, scale: 6 }).notNull(),
  discount: numeric("discount", { precision: 19, scale: 6 }).notNull(),
  subtotal: numeric("subtotal", { precision: 19, scale: 6 }).notNull(),
  taxRate: numeric("tax_rate", { precision: 9, scale: 6 }).notNull(),
  taxAmount: numeric("tax_amount", { precision: 19, scale: 6 }).notNull(),
  lineTotal: numeric("line_total", { precision: 19, scale: 6 }).notNull(),
});

export const saleTenders = pgTable("sale_tenders", {
  id: uuid("id").defaultRandom().primaryKey(),
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  saleId: uuid("sale_id").notNull(),
  tenderType: text("tender_type").notNull(),
  amount: numeric("amount", { precision: 19, scale: 6 }).notNull(),
  reference: text("reference"),
  externalResult: text("external_result"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const storeCheckoutSettings = pgTable("store_checkout_settings", {
  tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
  storeId: uuid("store_id").notNull(),
  currencyCode: text("currency_code").notNull(),
  currencyScale: smallint("currency_scale").notNull(),
  taxRate: numeric("tax_rate", { precision: 9, scale: 6 }).notNull(),
  taxInclusive: boolean("tax_inclusive").notNull(),
  taxRounding: text("tax_rounding").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
