import { pgTable, text, uuid, timestamp, numeric, boolean, index, smallint, uniqueIndex } from "drizzle-orm/pg-core";

import { tenants } from "./tenants";
import { stores } from "./stores";

/**
 * Store configuration and business profile.
 *
 * Every store has exactly one settings row. Shares the same tenant scoping
 * as stores; RLS enforces `pos.current_tenant_id() = tenant_id`.
 *
 * Rules:
 * - One row per store (unique composite on storeId + tenantId).
 * - All fields optional except tenantId + storeId combination.
 * - currency_code: ISO-4217 three-letter code (e.g. USD, EUR, JPY).
 *   Stored as text; validated by app logic against approved list.
 * - currency_scale: number of minor units (0–4). 0 = whole units,
 *   4 = 1/10000. Determines decimal display and rounding policy.
 * - tax_rate: default tax rate as decimal fraction (0.0–1.0), e.g. 0.0825
 *   for 8.25%. Zero is explicit "no tax".
 * - tax_inclusive: when true, prices include tax (tax-exclusive display
 *   requires recalculating tax at point of sale).
 * - tax_rounding: rounding policy; only 'half_up' is implemented.
 * - locale: BCP-47 locale string for display formatting (e.g. "en-US", "de-DE").
 * - timezone: IANA time zone identifier (e.g. "America/New_York",
 *   "Europe/Paris"). Used to convert UTC sale timestamps to local time.
 * - country: ISO 3166-1 alpha-2 country code (e.g. "US", "DE").
 * - address: free-form store address for receipts and reports.
 * - business_name: legal or trading name displayed on receipts and reports.
 * - phone: store contact phone number.
 * - email: store contact email.
 * - active: if false, the store is deactivated; no new sales should be
 *   accepted but existing history is preserved.
 * - deleted_at: soft delete; app role never granted DELETE.
 */
export const storeSettings = pgTable(
  "store_settings",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id),
    businessName: text("business_name"),
    legalName: text("legal_name"),
    address: text("address"),
    country: text("country"),
    timezone: text("timezone"),
    locale: text("locale"),
    currencyCode: text("currency_code"),
    currencyScale: smallint("currency_scale"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 4 }).default("0"),
    taxInclusive: boolean("tax_inclusive").default(false),
    taxRounding: text("tax_rounding").default("half_up"),
    phone: text("phone"),
    email: text("email"),
    active: boolean("active").default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at"),
  },
  (table) => [
    index("store_settings_tenant_id_idx").on(table.tenantId),
    // One settings row per store; composite unique prevents duplicates
    uniqueIndex("store_settings_store_tenant_unique").on(
      table.tenantId,
      table.storeId,
    ),
    // Composite FK for RLS and referential integrity
    index("store_settings_store_fk").on(table.storeId, table.tenantId),
  ],
);

export type StoreSettings = any;
/** Simplified insert type - omit internal DB columns */
export type InsertStoreSettings = {
  tenantId: string;
  storeId: string;
  businessName?: string;
  legalName?: string;
  address?: string;
  country?: string;
  timezone?: string;
  locale?: string;
  currencyCode?: string;
  currencyScale?: number;
  taxRate?: number;
  taxInclusive?: boolean;
  taxRounding?: string;
  phone?: string;
  email?: string;
  active?: boolean;
};