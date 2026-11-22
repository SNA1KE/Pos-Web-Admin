import { pgTable, text, uuid, timestamp, numeric, boolean, index, smallint } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants } from "./tenants";
import { stores } from "./stores";
import { memberships } from "./auth";

/**
 * Commission rules. Configurable by authorized managers.
 * Supports percentage-based commissions with effective dates.
 */
export const commissionRules = pgTable(
  "commission_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    storeId: uuid("store_id").references(() => stores.id),
    employeeUserId: uuid("employee_user_id").references(() => memberships.userId),
    name: text("name").notNull(),
    ruleType: text("rule_type").notNull(), // 'percentage' or 'fixed'
    rate: numeric("rate", { precision: 9, scale: 6 }).notNull(), // percentage as decimal or fixed amount
    currencyCode: text("currency_code").notNull(),
    active: boolean("active").notNull().default(true),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull().defaultNow(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by"),
  },
  (table) => [
    index("commission_rules_tenant_idx").on(table.tenantId),
    index("commission_rules_employee_idx").on(table.employeeUserId),
    index("commission_rules_store_idx").on(table.storeId),
  ],
);

/**
 * Commission records. One per sale per applicable rule.
 * Immutable after creation; adjustments create new records.
 */
export const commissionRecords = pgTable(
  "commission_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    employeeUserId: uuid("employee_user_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    ruleId: uuid("rule_id").notNull().references(() => commissionRules.id),
    ruleVersion: text("rule_version").notNull(),
    baseAmount: numeric("base_amount", { precision: 19, scale: 6 }).notNull(),
    rate: numeric("rate", { precision: 9, scale: 6 }).notNull(),
    commissionAmount: numeric("commission_amount", { precision: 19, scale: 6 }).notNull(),
    currencyCode: text("currency_code").notNull(),
    status: text("status").notNull().default("accrued"), // accrued, adjusted, paid
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    adjustedBy: uuid("adjusted_by"),
    adjustedAt: timestamp("adjusted_at", { withTimezone: true }),
    adjustmentReason: text("adjustment_reason"),
  },
  (table) => [
    index("commission_records_tenant_idx").on(table.tenantId),
    index("commission_records_employee_idx").on(table.employeeUserId),
    index("commission_records_sale_idx").on(table.saleId),
    // Prevent duplicate commission for same sale+rule
    // (application-level idempotency key on saleId+ruleId)
  ],
);

/**
 * Tip records. One per tender that includes a tip.
 */
export const tipRecords = pgTable(
  "tip_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull().references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    employeeUserId: uuid("employee_user_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    tenderId: uuid("tender_id").notNull(),
    tipAmount: numeric("tip_amount", { precision: 19, scale: 6 }).notNull(),
    currencyCode: text("currency_code").notNull(),
    status: text("status").notNull().default("recorded"), // recorded, allocated, adjusted, paid
    allocatedTo: uuid("allocated_to"), // employee who receives the tip
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    adjustedBy: uuid("adjusted_by"),
    adjustedAt: timestamp("adjusted_at", { withTimezone: true }),
    adjustmentReason: text("adjustment_reason"),
  },
  (table) => [
    index("tip_records_tenant_idx").on(table.tenantId),
    index("tip_records_employee_idx").on(table.employeeUserId),
    index("tip_records_sale_idx").on(table.saleId),
  ],
);

export type CommissionRule = typeof commissionRules.$inferSelect;
export type CommissionRecord = typeof commissionRecords.$inferSelect;
export type TipRecord = typeof tipRecords.$inferSelect;