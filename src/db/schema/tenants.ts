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
 *
 * `status` (0023): 'pending' until a platform admin approves the sign-up request;
 * only 'active' companies can sign in or use tills.
 */
export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
  contactName: text("contact_name"),
  contactPhone: text("contact_phone"),
  signupNote: text("signup_note"),
  colorMain: text("color_main"),
  colorBackground: text("color_background"),
  colorText: text("color_text"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
