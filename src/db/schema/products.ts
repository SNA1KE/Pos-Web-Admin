import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { tenants } from "./tenants";

/**
 * Parent product ("matrix inventory" parent, e.g. "T-Shirt").
 *
 * Rules:
 *  - Tenant-owned: `tenant_id` is NOT NULL, RLS is ENABLEd and FORCEd, and the
 *    runtime role is granted SELECT/INSERT/UPDATE only (no DELETE).
 *  - Lifecycle is `archived_at`, not `deleted_at`: archiving is a visible,
 *    reversible business state that the admin catalog still lists on request,
 *    whereas `deleted_at` in this codebase means "hidden from the application".
 *  - `UNIQUE (id, tenant_id)` exists solely so that `product_variants` can carry a
 *    composite, tenant-aware foreign key. Without it a bug could attach a variant
 *    to another tenant's product while both rows satisfied their own RLS checks.
 */
export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    description: text("description"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("products_tenant_id_idx").on(table.tenantId),
    uniqueIndex("products_id_tenant_unique").on(table.id, table.tenantId),
    check("products_name_length_check", sql`char_length(${table.name}) between 1 and 200`),
    check(
      "products_description_length_check",
      sql`${table.description} is null or char_length(${table.description}) <= 2000`,
    ),
  ],
);
