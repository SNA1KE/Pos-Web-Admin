import { pgTable, text, uuid, timestamp, index } from 'drizzle-orm/pg-core';

import { tenants } from './tenants';

/**
 * Customer records.
 *
 * Rules:
 * - Tenant-scoped; every customer belongs to a tenant.
 * - Name is required; email and phone are optional (walk-in sales don't require a customer).
 * - Status: 'active' | 'archived'; archived customers preserve historical sales.
 * - Soft delete via deleted_at; no hard delete (GDPR compliance, preserve sales history).
 * - Notes are optional and authorizd by manager/owner role.
 * - Email/phone uniqueness is per-tenant and only for non-archived rows (enforced by app logic + partial unique index).
 */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    notes: text('notes'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('customers_tenant_id_idx').on(table.tenantId),
    // Partial unique index: email must be unique per tenant among active (non-archived) customers
    // Implemented via application logic and partial unique index in RLS migration
    index('customers_tenant_email_unique').on(table.tenantId, table.email),
    // Partial unique index: phone must be unique per tenant among active (non-archived) customers
    index('customers_tenant_phone_unique').on(table.tenantId, table.phone),
  ],
);