import { sql } from "drizzle-orm";
import {
  bigserial,
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { saleLines } from "./sales";
import { memberships } from "./auth";

import { sales } from "./sales";
import { stores } from "./stores";
import { tenants } from "./tenants";

/**
 * RET-01: sales_returns - return header records.
 * Tenant-isolated via RLS. pos_app may insert, and may update decision columns only.
 */
export const salesReturns = pgTable(
  "sales_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").notNull(),
    saleId: uuid("sale_id").notNull(),
    saleNumber: bigserial("sale_number", { mode: "number" }).notNull(),
    employeeUserId: uuid("employee_user_id").notNull(),
    shiftId: uuid("shift_id"),
    /** A void is a completed return of every line. */
    kind: text("kind").notNull().default("return"),
    status: text("status").notNull().default("requested"),
    reason: text("reason").notNull(),
    disposition: text("disposition"), // 'restock' | 'damaged' | 'unsellable' | null
    requestedAt: timestamp("requested_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    managerUserId: uuid("manager_user_id"),
    managerApprovedAt: timestamp("manager_approved_at", { withTimezone: true }),
    currencyCode: text("currency_code").notNull(),
    currencyScale: smallint("currency_scale").notNull(),
  },
  (table) => [
    index("sales_returns_tenant_idx").on(table.tenantId),
    index("sales_returns_store_sale_idx").on(table.tenantId, table.storeId, table.saleId),
    foreignKey({
      name: "sales_returns_store_tenant_fk",
      columns: [table.storeId, table.tenantId],
      foreignColumns: [stores.id, stores.tenantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sales_returns_employee_membership_fk",
      columns: [table.tenantId, table.employeeUserId],
      foreignColumns: [memberships.tenantId, memberships.userId],
    }).onDelete("restrict"),
    foreignKey({
      name: "sales_returns_sale_fk",
      columns: [table.saleId, table.tenantId],
      foreignColumns: [sales.id, sales.tenantId],
    }).onDelete("restrict"),
    uniqueIndex("sales_returns_one_void_per_sale")
      .on(table.tenantId, table.saleId)
      .where(sql`${table.kind} = 'void'`),
    check("sales_returns_kind_check", sql`${table.kind} in ('return', 'void')`),
    check("sales_returns_status_check", sql`${table.status} in ('requested', 'completed', 'rejected', 'pending-sync')`),
    check(
      "sales_returns_reason_length_check",
      sql`char_length(${table.reason}) between 1 and 200`,
    ),
    check(
      "sales_returns_disposition_check",
      sql`${table.disposition} IS NULL OR ${table.disposition} in ('restock', 'damaged', 'unsellable')`,
    ),
  ],
);

/**
 * RET-01: sales_return_lines - individual line items within a return.
 * Tracks quantity returned per original sale line, with snapshot of sold price/discount/tax.
 */
export const salesReturnLines = pgTable(
  "sales_return_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    returnId: uuid("return_id").notNull(),
    saleLineId: uuid("sale_line_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    sku: text("sku").notNull(),
    productName: text("product_name").notNull(),
    variantName: text("variant_name").notNull(),
    description: text("description"),
    soldQuantity: numeric("sold_quantity").notNull(),
    returnedQuantity: numeric("returned_quantity").notNull(),
    unitPrice: numeric("unit_price", { precision: 19, scale: 6 }).notNull(),
    discount: numeric("discount", { precision: 19, scale: 6 }).notNull(),
    taxRate: numeric("tax_rate", { precision: 9, scale: 6 }).notNull(),
    taxAmount: numeric("tax_amount", { precision: 19, scale: 6 }).notNull(),
    lineTotal: numeric("line_total", { precision: 19, scale: 6 }).notNull(),
  },
  (table) => [
    index("sales_return_lines_return_idx").on(table.tenantId, table.returnId),
    index("sales_return_lines_sale_line_idx").on(table.tenantId, table.saleLineId),
    foreignKey({
      name: "sales_return_lines_return_fk",
      columns: [table.returnId, table.tenantId],
      foreignColumns: [salesReturns.id, salesReturns.tenantId],
    }).onDelete("cascade"),
    foreignKey({
      name: "sales_return_lines_sale_line_fk",
      columns: [table.saleLineId, table.tenantId],
      foreignColumns: [saleLines.id, saleLines.tenantId],
    }).onDelete("restrict"),
    check("sales_return_lines_quantity_check", sql`${table.returnedQuantity} > 0`),
    check(
      "sales_return_lines_must_not_exceed_sold_check",
      sql`${table.returnedQuantity} <= ${table.soldQuantity}`,
    ),
  ],
);

/**
 * RET-01: refunds - refund records linked to returns or sales.
 * Records money returned through approved tender methods.
 */
export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    returnId: uuid("return_id"), // NULL when refund is issued without a return header
    saleId: uuid("sale_id"),
    employeeUserId: uuid("employee_user_id").notNull(),
    shiftId: uuid("shift_id"),
    status: text("status").notNull().default("pending"), // 'pending' | 'completed' | 'rejected' | 'failed'
    refundMethod: text("refund_method").notNull(), // 'cash' | 'check' | 'external_terminal'
    tenderTypeFromSale: text("tender_type_from_sale"), // which tender from the original sale
    amount: numeric("amount", { precision: 19, scale: 6 }).notNull(),
    reference: text("reference"), // check number or terminal reference
    externalResult: text("external_result"), // external terminal result code
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    index("refunds_tenant_idx").on(table.tenantId),
    index("refunds_tenant_return_idx").on(table.tenantId, table.returnId),
    index("refunds_tenant_sale_idx").on(table.tenantId, table.saleId),
    foreignKey({
      name: "refunds_tenant_fk",
      columns: [table.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "refunds_return_fk",
      columns: [table.returnId],
      foreignColumns: [salesReturns.id],
    }).onDelete("set null"),
    foreignKey({
      name: "refunds_sale_fk",
      columns: [table.saleId, table.tenantId],
      foreignColumns: [sales.id, sales.tenantId],
    }).onDelete("restrict"),
    check("refunds_amount_positive_check", sql`${table.amount} > 0`),
    check("refunds_status_check", sql`${table.status} in ('pending', 'completed', 'rejected', 'failed')`),
    check(
      "refunds_refundMethod_check",
      sql`${table.refundMethod} in ('cash', 'check', 'external_terminal')`,
    ),
    check(
      "refunds_reference_length_check",
      sql`char_length(${table.reference}) between 1 and 200`,
    ),
    check(
      "refunds_external_result_length_check",
      sql`char_length(${table.externalResult}) between 1 and 2000`,
    ),
  ],
);