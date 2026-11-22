import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Tenant root table.
 *
 * PostgreSQL RLS is NOT declared here. It is applied in the custom migration
 * `drizzle/*_rls.sql` so that enabling policies and enabling RLS cannot drift
 * apart from the grants that make them meaningful.
 *
 * `tenants` is deliberately not `FORCE`d: it has no `tenant_id` column, and the
 * only policy restricts it to the caller's own row. The owner (migration role)
 * still needs unrestricted access for provisioning.
 */
export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
