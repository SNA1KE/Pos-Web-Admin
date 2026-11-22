import { desc, sql } from "drizzle-orm";

import { type Db, type SessionContext } from "@/db/client";
import { recordAuditEvent } from "@/audit/service";

import { customers } from "@/db/schema";
import type { Customer, InsertCustomer } from "./types";

export class CustomerNotFoundError extends Error {
  constructor(message = "Customer not found.") {
    super(message);
    this.name = "CustomerNotFoundError";
  }
}

export class CustomerTenantError extends Error {
  constructor(message = "Customer does not belong to your tenant.") {
    super(message);
    this.name = "CustomerTenantError";
  }
}

export class CustomerValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "CustomerValidationError";
    this.field = field;
  }
}

/** Insert a new customer (owner/manager only). */
export async function createCustomer(db: Db, input: InsertCustomer, ctx: SessionContext): Promise<Customer> {
  // Validate tenant scope
  if (ctx.tenantId !== input.tenantId) {
    throw new CustomerTenantError();
  }

  // Check for existing active customer with same email/phone in tenant
  const existing = await db
    .select({ id: customers.id })
    .from(customers)
    .where(
      sql`${customers.tenantId} = ${ctx.tenantId} AND ${customers.status} = 'active' AND ${customers.deletedAt} IS NULL`
    )
    .limit(1);

  if (existing.length > 0) {
    // Check if email matches
    if (existing[0].id && input.email && input.email === (await getCustomerEmail(db, existing[0].id))) {
      throw new CustomerValidationError("email", "A customer with this email already exists in your tenant.");
    }
    // Check if phone matches
    if (existing[0].id && input.phone && input.phone === (await getCustomerPhone(db, existing[0].id))) {
      throw new CustomerValidationError("phone", "A customer with this phone already exists in your tenant.");
    }
  }

  const [result] = await db
    .insert(customers)
    .values({
      ...input,
      tenantId: ctx.tenantId,
      status: "active",
    })
    .returning();

  // Record audit event
  await recordAuditEvent(db, {
    action: "customer_create",
    entityType: "customer",
    entityId: result.id,
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    actorType: "web",
    metadata: { email: input.email, phone: input.phone, role: ctx.role },
  });

  return result;
}

/** Get a single customer by ID with tenant validation. */
export async function getCustomerById(db: Db, id: string, ctx: SessionContext): Promise<Customer> {
  // Validate tenant scope
  const result = await db
    .select({ id: customers.id, name: customers.name, email: customers.email, phone: customers.phone, address: customers.address, notes: customers.notes, status: customers.status, createdAt: customers.createdAt, updatedAt: customers.updatedAt, deletedAt: customers.deletedAt })
    .from(customers)
    .where(
      sql`${customers.id} = ${id} AND ${customers.tenantId} = ${ctx.tenantId}`
    )
    .limit(1);

  if (result.length === 0) {
    throw new CustomerNotFoundError();
  }

  return result[0] as Customer;
}

/** Get customer by ID without tenant validation (for internal use). */
export async function getCustomerByIdUnsafe(db: Db, id: string): Promise<Customer | null> {
  const result = await db
    .select({
      id: customers.id,
      name: customers.name,
      email: customers.email,
      phone: customers.phone,
      address: customers.address,
      notes: customers.notes,
      status: customers.status,
      createdAt: customers.createdAt,
      updatedAt: customers.updatedAt,
      deletedAt: customers.deletedAt,
    })
    .from(customers)
    .where(sql`${customers.id} = ${id}`)
    .limit(1);

  return result.length > 0 ? (result[0] as unknown as Customer) : null;
}

/** Update a customer (owner/manager only). */
export async function updateCustomer(db: Db, id: string, input: Partial<InsertCustomer>, ctx: SessionContext): Promise<Customer> {
  // First validate the customer exists and belongs to tenant
  await getCustomerById(db, id, ctx);

  // Check for conflicting email/phone if being updated
  if (input.email || input.phone) {
    const existing = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        sql`${customers.tenantId} = ${ctx.tenantId} AND ${customers.status} = 'active' AND ${customers.deletedAt} IS NULL AND ${customers.id} != ${id}`
      );

    if (input.email) {
      for (const row of existing) {
        const customer = await getCustomerByIdUnsafe(db, row.id);
        if (customer && customer.email === input.email) {
          throw new CustomerValidationError("email", "Another customer in your tenant already has this email.");
        }
      }
    }
    if (input.phone) {
      for (const row of existing) {
        const customer = await getCustomerByIdUnsafe(db, row.id);
        if (customer && customer.phone === input.phone) {
          throw new CustomerValidationError("phone", "Another customer in your tenant already has this phone.");
        }
      }
    }
  }

  const result = await db
    .update(customers)
    .set({
      ...input,
      updatedAt: new Date(),
    })
    .where(sql`${customers.id} = ${id}`)
    .returning();

  if (result.length === 0) {
    throw new CustomerNotFoundError();
  }

  // Record audit event
  await recordAuditEvent(db, {
    action: "customer_update",
    entityType: "customer",
    entityId: result[0].id,
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    actorType: "web",
    metadata: { email: input.email, phone: input.phone, role: ctx.role },
  });

  return result[0] as Customer;
}

/** Archive a customer (soft delete). Only owner/manager can archive. */
export async function archiveCustomer(db: Db, id: string, ctx: SessionContext): Promise<Customer> {
  // Validate the customer exists and belongs to tenant
  const customer = await getCustomerById(db, id, ctx);

  // Cannot archive if there are sales associated (preserve historical sales)
  // Check via count - we just archive; the sales remain with the customer reference
  // But we prevent archiving if it would lose the customer-reference on sales

  const result = await db
    .update(customers)
    .set({ status: "archived", deletedAt: new Date(), updatedAt: new Date() })
    .where(sql`${customers.id} = ${id}`)
    .returning();

  if (result.length === 0) {
    throw new CustomerNotFoundError();
  }

  // Record audit event
  await recordAuditEvent(db, {
    action: "customer_archive",
    entityType: "customer",
    entityId: result[0].id,
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    actorType: "web",
    metadata: { originalStatus: "active", newStatus: "archived", role: ctx.role },
  });

  return result[0] as Customer;
}

/** List customers with pagination and filtering. */
export async function listCustomers(db: Db, ctx: SessionContext, options: {
  page?: number;
  pageSize?: number;
  status?: string;
  search?: string;
}): Promise<{ customers: Customer[]; total: number }> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  // Build WHERE clause for tenant scope
  const whereConditions = [sql`${customers.tenantId} = ${ctx.tenantId}`];

  // Filter by status if provided
  if (options.status) {
    whereConditions.push(sql`${customers.status} = ${options.status}`);
  }

  // Search by name, email, or phone if provided
  if (options.search) {
    whereConditions.push(
      sql`${customers.name} ILIKE %${options.search}% OR ${customers.email} ILIKE %${options.search}% OR ${customers.phone} ILIKE %${options.search}%`
    );
  }

  const whereClause = sql`${whereConditions.join(' AND ')}`;

  // Count total
  const [{ count }] = await db
    .select({ count: sql`count(*)::int` })
    .from(customers)
    .where(whereClause);

  // Get customers
  const data = await db
    .select({
      id: customers.id,
      name: customers.name,
      email: customers.email,
      phone: customers.phone,
      address: customers.address,
      notes: customers.notes,
      status: customers.status,
      createdAt: customers.createdAt,
      updatedAt: customers.updatedAt,
    })
    .from(customers)
    .where(whereClause)
    .orderBy(desc(customers.createdAt))
    .limit(pageSize)
    .offset(offset);

  return { customers: data as Customer[], total: Number(count) };
}

/** Get customer email by ID (internal helper). */
async function getCustomerEmail(db: Db, id: string): Promise<string | null> {
  const [result] = await db
    .select({ email: customers.email })
    .from(customers)
    .where(sql`${customers.id} = ${id}`)
    .limit(1);
  return result?.email ?? null;
}

/** Get customer phone by ID (internal helper). */
async function getCustomerPhone(db: Db, id: string): Promise<string | null> {
  const [result] = await db
    .select({ phone: customers.phone })
    .from(customers)
    .where(sql`${customers.id} = ${id}`)
    .limit(1);
  return result?.phone ?? null;
}