import { and, desc, eq, ilike, ne, or, sql } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import type { Db, SessionContext } from "@/db/client";
import { customers } from "@/db/schema";

import type { CustomerInput } from "./validation";

export type Customer = typeof customers.$inferSelect;

const MANAGER_ROLES = new Set(["owner", "manager"]);

export class CustomerNotFoundError extends Error {
  constructor(message = "Customer not found.") {
    super(message);
    this.name = "CustomerNotFoundError";
  }
}

export class CustomerForbiddenError extends Error {
  constructor(message = "Only an owner or manager can change customers.") {
    super(message);
    this.name = "CustomerForbiddenError";
  }
}

export class CustomerValidationError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = "CustomerValidationError";
  }
}

export function canManageCustomers(role: string): boolean {
  return MANAGER_ROLES.has(role);
}

function requireManager(ctx: SessionContext): void {
  if (!canManageCustomers(ctx.role)) throw new CustomerForbiddenError();
}

/** Email and phone are unique among a tenant's active customers. */
async function requireUnique(
  db: Db,
  ctx: SessionContext,
  input: { email?: string | null; phone?: string | null },
  exceptId?: string,
): Promise<void> {
  // Serialize per tenant: the check below is not backed by a unique index.
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${ctx.tenantId}:customers`}, 0))`,
  );
  for (const field of ["email", "phone"] as const) {
    const value = input[field];
    if (!value) continue;
    const clash = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, ctx.tenantId),
          eq(customers.status, "active"),
          sql`lower(${customers[field]}) = lower(${value})`,
          exceptId ? ne(customers.id, exceptId) : undefined,
        ),
      )
      .limit(1);
    if (clash[0]) {
      throw new CustomerValidationError(field, `Another customer already uses this ${field}.`);
    }
  }
}

async function audit(
  db: Db,
  ctx: SessionContext,
  action: string,
  id: string,
  fields: string[] = [],
): Promise<void> {
  // Audit rows are append-only, so they hold field names, never personal data that a
  // later anonymization request would have to erase.
  await recordAuditEvent(db, {
    action,
    entityType: "customer",
    entityId: id,
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    actorType: "web",
    metadata: { role: ctx.role, fields },
  });
}

const owned = (ctx: SessionContext, id: string) =>
  and(eq(customers.id, id), eq(customers.tenantId, ctx.tenantId));

export async function createCustomer(
  db: Db,
  input: CustomerInput,
  ctx: SessionContext,
): Promise<Customer> {
  requireManager(ctx);
  await requireUnique(db, ctx, input);
  const [created] = await db
    .insert(customers)
    .values({ ...input, tenantId: ctx.tenantId })
    .returning();
  await audit(db, ctx, "customer_create", created!.id);
  return created!;
}

export async function getCustomerById(
  db: Db,
  id: string,
  ctx: SessionContext,
): Promise<Customer> {
  const [found] = await db.select().from(customers).where(owned(ctx, id)).limit(1);
  if (!found) throw new CustomerNotFoundError();
  return found;
}

export async function updateCustomer(
  db: Db,
  id: string,
  input: Partial<CustomerInput>,
  ctx: SessionContext,
): Promise<Customer> {
  requireManager(ctx);
  await getCustomerById(db, id, ctx);
  await requireUnique(db, ctx, input, id);
  const [updated] = await db
    .update(customers)
    .set({ ...input, updatedAt: new Date() })
    .where(owned(ctx, id))
    .returning();
  await audit(db, ctx, "customer_update", id, Object.keys(input));
  return updated!;
}

/** Archiving hides a customer; past sales keep their reference. */
export async function setCustomerArchived(
  db: Db,
  id: string,
  archived: boolean,
  ctx: SessionContext,
): Promise<Customer> {
  requireManager(ctx);
  const current = await getCustomerById(db, id, ctx);
  if (!archived) await requireUnique(db, ctx, current, id);
  const now = new Date();
  const [updated] = await db
    .update(customers)
    .set({
      status: archived ? "archived" : "active",
      deletedAt: archived ? now : null,
      updatedAt: now,
    })
    .where(owned(ctx, id))
    .returning();
  await audit(db, ctx, archived ? "customer_archive" : "customer_restore", id);
  return updated!;
}

export async function listCustomers(
  db: Db,
  ctx: SessionContext,
  options: { page: number; pageSize: number; status?: string; search?: string },
): Promise<{ customers: Customer[]; total: number }> {
  const term = options.search?.trim();
  // Escape LIKE wildcards so a search for "50%" means those characters.
  const pattern = term ? `%${term.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = and(
    eq(customers.tenantId, ctx.tenantId),
    options.status ? eq(customers.status, options.status) : undefined,
    pattern
      ? or(
          ilike(customers.name, pattern),
          ilike(customers.email, pattern),
          ilike(customers.phone, pattern),
        )
      : undefined,
  );
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(customers)
    .where(where);
  const rows = await db
    .select()
    .from(customers)
    .where(where)
    .orderBy(desc(customers.createdAt), desc(customers.id))
    .limit(options.pageSize)
    .offset((options.page - 1) * options.pageSize);
  return { customers: rows, total };
}
