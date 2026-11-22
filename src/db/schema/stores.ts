import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { tenants } from "./tenants";

/**
 * Tenant-owned baseline table.
 *
 * Rules this table establishes for every later tenant-owned table:
 *  - `tenant_id` is NOT NULL and references the tenant root.
 *  - RLS is ENABLEd and FORCEd in the custom RLS migration, with a single
 *    policy for ALL that checks both USING and WITH CHECK against
 *    `pos.current_tenant_id()`.
 *  - Soft delete only (`deleted_at`); the app role is never granted DELETE.
 *  - Any non-primary unique index must include `tenant_id` (asserted by test G9),
 *    otherwise it collides across tenants and leaks row existence.
 */
export const stores = pgTable(
  "stores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("stores_tenant_id_idx").on(table.tenantId),
    // Required by tenant-aware composite foreign keys from inventory rows.
    uniqueIndex("stores_id_tenant_unique").on(table.id, table.tenantId),
  ],
);
