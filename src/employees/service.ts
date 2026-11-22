import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";

import { hashPassword, hashPin } from "@/auth/password";
import { recordAuditEvent } from "@/audit/service";
import { withSession, type Db, type SessionContext } from "@/db/client";

import type { EmployeeCreateInput, EmployeeUpdateInput } from "./validation";

export type EmployeeRole = "owner" | "manager" | "cashier";

export interface EmployeeDto {
  id: string;
  email: string;
  displayName: string | null;
  role: EmployeeRole;
  active: boolean;
  pinConfigured: boolean;
  storeIds: string[];
  revokedAt: string | null;
}

export interface EmployeeStoreDto {
  id: string;
  name: string;
}

export class EmployeeForbiddenError extends Error {
  constructor(message = "Your role cannot manage employees.") {
    super(message);
    this.name = "EmployeeForbiddenError";
  }
}

export class EmployeeNotFoundError extends Error {
  constructor(message = "Employee not found.") {
    super(message);
    this.name = "EmployeeNotFoundError";
  }
}

export class EmployeeEmailTakenError extends Error {
  constructor(message = "An account with that email already exists.") {
    super(message);
    this.name = "EmployeeEmailTakenError";
  }
}

export class EmployeeStoreNotFoundError extends Error {
  constructor(message = "One or more selected stores are not available to you.") {
    super(message);
    this.name = "EmployeeStoreNotFoundError";
  }
}

export class EmployeeSelfPrivilegeError extends Error {
  constructor(message = "You cannot change your own role or deactivate yourself.") {
    super(message);
    this.name = "EmployeeSelfPrivilegeError";
  }
}

export class EmployeeOpenShiftError extends Error {
  constructor(message = "Close this employee's open shift before deactivating them.") {
    super(message);
    this.name = "EmployeeOpenShiftError";
  }
}

export class EmployeeValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "EmployeeValidationError";
    this.field = field;
  }
}

interface PgDetails {
  code?: string;
  message?: string;
}

function findPgDetails(error: unknown): PgDetails {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof candidate.code === "string") {
      return {
        code: candidate.code,
        message: typeof candidate.message === "string" ? candidate.message : undefined,
      };
    }
    current = candidate.cause;
  }
  return {};
}

function mapDatabaseError(error: unknown): never {
  const details = findPgDetails(error);
  const message = details.message ?? "";

  if (details.code === "23505") {
    throw new EmployeeEmailTakenError();
  }
  if (details.code === "P0001") {
    if (message.includes("AUTH_REQUIRED")) throw new EmployeeForbiddenError("Not authenticated.");
    if (message.includes("SELF_PRIVILEGE")) throw new EmployeeSelfPrivilegeError();
    if (message.includes("OPEN_SHIFT")) throw new EmployeeOpenShiftError();
    if (message.includes("EMPLOYEE_NOT_FOUND")) throw new EmployeeNotFoundError();
    if (message.includes("STORE_NOT_FOUND")) throw new EmployeeStoreNotFoundError();
    if (message.includes("STORE_REQUIRED")) {
      throw new EmployeeValidationError("storeIds", "Select at least one store.");
    }
    if (message.includes("INVALID_ROLE")) {
      throw new EmployeeValidationError("role", "Choose a valid role.");
    }
    if (message.includes("INVALID_EMAIL")) {
      throw new EmployeeValidationError("email", "Enter a valid email address.");
    }
    if (message.includes("INVALID_DISPLAY_NAME")) {
      throw new EmployeeValidationError("displayName", "Name must be 1-100 characters.");
    }
    if (message.includes("FORBIDDEN")) throw new EmployeeForbiddenError();
  }

  throw error;
}

async function run<T>(
  sessionId: string,
  work: (db: Db, context: SessionContext) => Promise<T>,
): Promise<T> {
  try {
    return await withSession(sessionId, work);
  } catch (error) {
    return mapDatabaseError(error);
  }
}

function toIso(value: Date | string | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapEmployee(row: {
  user_id: string;
  email: string;
  display_name: string | null;
  role: string;
  revoked_at: Date | null;
  pin_configured: boolean;
  store_ids: string[] | null;
}): EmployeeDto {
  return {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role as EmployeeRole,
    active: row.revoked_at === null,
    pinConfigured: row.pin_configured,
    storeIds: row.store_ids ?? [],
    revokedAt: toIso(row.revoked_at),
  };
}

export function isEmployeeManager(role: string): boolean {
  return role === "owner" || role === "manager";
}

export async function listEmployees(sessionId: string): Promise<EmployeeDto[]> {
  const rows = await run(sessionId, async (db) => {
    const result = await db.execute(sql`
      SELECT user_id, email, display_name, role, revoked_at, pin_configured, store_ids
        FROM auth.list_employees()
    `);
    return result.rows as Array<Parameters<typeof mapEmployee>[0]>;
  });
  return rows.map(mapEmployee);
}

export async function listAssignableStores(sessionId: string): Promise<EmployeeStoreDto[]> {
  const rows = await run(sessionId, async (db) => {
    const result = await db.execute(sql`
      SELECT store_id, name FROM auth.list_assignable_stores()
    `);
    return result.rows as Array<{ store_id: string; name: string }>;
  });
  return rows.map((row) => ({ id: row.store_id, name: row.name }));
}

/**
 * Builds a typed UUID array without relying on implicit JS-array serialization.
 * Drizzle binds an interpolated array as one value, which node-postgres then sends
 * as a scalar text parameter for `uuid[]` call arguments.
 */
function uuidArray(values: string[]) {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}::uuid`),
    sql`, `,
  )}]`;
}

export async function createEmployee(
  sessionId: string,
  input: EmployeeCreateInput,
): Promise<EmployeeDto> {
  const pinHash = await hashPin(input.pin);
  // Employees use a PIN at the terminal, not a merchant password. A random, unknown
  // password keeps the global identity row internally consistent without creating a
  // second weak login path.
  const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));

  const employee = await run(sessionId, async (db, context) => {
    const result = await db.execute(sql`
      SELECT auth.create_employee(
        ${input.email},
        ${input.displayName},
        ${input.role},
        ${passwordHash},
        ${pinHash},
        ${uuidArray(input.storeIds)}
      ) AS user_id
    `);
    const userId = (result.rows as Array<{ user_id: string }>)[0]?.user_id;
    if (!userId) {
      throw new Error("create_employee returned no user id");
    }

    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      storeId: input.storeIds.length === 1 ? input.storeIds[0]! : null,
      actorUserId: context.userId,
      actorType: "web",
      action: "employee.created",
      entityType: "employee",
      entityId: userId,
      metadata: {
        role: input.role,
        storeIds: input.storeIds,
        pinConfigured: true,
      },
    });

    const list = await db.execute(sql`
      SELECT user_id, email, display_name, role, revoked_at, pin_configured, store_ids
        FROM auth.list_employees()
       WHERE user_id = ${userId}::uuid
    `);
    const row = (list.rows as Array<Parameters<typeof mapEmployee>[0]>)[0];
    if (!row) {
      throw new EmployeeNotFoundError("The employee could not be reloaded.");
    }
    return mapEmployee(row);
  });

  return employee;
}

export async function updateEmployee(
  sessionId: string,
  userId: string,
  input: EmployeeUpdateInput,
): Promise<EmployeeDto> {
  return run(sessionId, async (db, context) => {
    await db.execute(sql`
      SELECT auth.update_employee(
        ${userId}::uuid,
        ${input.displayName},
        ${input.role},
        ${uuidArray(input.storeIds)}
      )
    `);

    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      storeId: input.storeIds.length === 1 ? input.storeIds[0]! : null,
      actorUserId: context.userId,
      actorType: "web",
      action: "employee.updated",
      entityType: "employee",
      entityId: userId,
      metadata: {
        role: input.role,
        storeIds: input.storeIds,
      },
    });

    const list = await db.execute(sql`
      SELECT user_id, email, display_name, role, revoked_at, pin_configured, store_ids
        FROM auth.list_employees()
       WHERE user_id = ${userId}::uuid
    `);
    const row = (list.rows as Array<Parameters<typeof mapEmployee>[0]>)[0];
    if (!row) {
      throw new EmployeeNotFoundError();
    }
    return mapEmployee(row);
  });
}

export async function deactivateEmployee(sessionId: string, userId: string): Promise<void> {
  return run(sessionId, async (db, context) => {
    const result = await db.execute(sql`
      SELECT auth.deactivate_employee(${userId}::uuid) AS deactivated
    `);
    if ((result.rows as Array<{ deactivated: boolean }>)[0]?.deactivated !== true) {
      throw new EmployeeNotFoundError();
    }
    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      actorType: "web",
      action: "employee.deactivated",
      entityType: "employee",
      entityId: userId,
    });
  });
}

export async function resetEmployeePin(
  sessionId: string,
  userId: string,
  pin: string,
): Promise<void> {
  const pinHash = await hashPin(pin);
  return run(sessionId, async (db, context) => {
    const result = await db.execute(sql`
      SELECT auth.reset_employee_pin(${userId}::uuid, ${pinHash}) AS reset
    `);
    if ((result.rows as Array<{ reset: boolean }>)[0]?.reset !== true) {
      throw new EmployeeNotFoundError();
    }
    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      actorType: "web",
      action: "employee.pin_reset",
      entityType: "employee",
      entityId: userId,
      metadata: { sessionsRevoked: true },
    });
  });
}
