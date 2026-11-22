import { sql } from "drizzle-orm";
import {
  bigint,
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
import { sales } from "./sales";
import { tenants } from "./tenants";

export const loyaltyAccounts = pgTable(
  "loyalty_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    pointsBalance: bigint("points_balance", { mode: "bigint" }).notNull().default(sql`0`),
    totalEarned: bigint("total_earned", { mode: "bigint" }).notNull().default(sql`0`),
    totalRedeemed: bigint("total_redeemed", { mode: "bigint" }).notNull().default(sql`0`),
    totalExpired: bigint("total_expired", { mode: "bigint" }).notNull().default(sql`0`),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    metadata: text("metadata"), // JSON
  },
  (table) => [
    index("loyalty_accounts_tenant_idx").on(table.tenantId),
    index("loyalty_accounts_customer_idx").on(table.customerId),
    index("loyalty_accounts_tenant_customer_idx").on(table.tenantId, table.customerId),
    check("loyalty_accounts_balance_non_negative", sql`${table.pointsBalance} >= 0`),
  ],
);

export const loyaltyLedger = pgTable(
  "loyalty_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => loyaltyAccounts.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    type: text("type").notNull(), // 'earn', 'redeem', 'adjustment', 'reversal', 'expire'
    points: bigint("points", { mode: "bigint" }).notNull(), // positive for earn/adjustment, negative for redeem/reversal/expire
    balanceAfter: bigint("balance_after", { mode: "bigint" }).notNull(),
    description: text("description").notNull(),
    saleId: uuid("sale_id").references(() => sales.id),
    returnId: uuid("return_id"),
    adjustmentReason: text("adjustment_reason"),
    adjustedBy: uuid("adjusted_by"),
    idempotencyKey: uuid("idempotency_key"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("loyalty_ledger_tenant_idx").on(table.tenantId),
    index("loyalty_ledger_account_idx").on(table.accountId),
    index("loyalty_ledger_customer_idx").on(table.customerId),
    index("loyalty_ledger_sale_idx").on(table.saleId),
    index("loyalty_ledger_tenant_account_idx").on(table.tenantId, table.accountId),
    index("loyalty_ledger_idempotency_idx").on(table.tenantId, table.idempotencyKey),
    check(
      "loyalty_ledger_type_check",
      sql`${table.type} in ('earn', 'redeem', 'adjustment', 'reversal', 'expire')`,
    ),
    check("loyalty_ledger_balance_check", sql`${table.balanceAfter} >= 0`),
  ],
);