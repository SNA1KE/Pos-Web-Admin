import { asc, isNull, sql } from "drizzle-orm";

import { isTenantId, withSession, type Db } from "@/db/client";
import { stores } from "@/db/schema";

import { generateDeviceToken, hashDeviceToken } from "./tokens";

/**
 * Device enrollment service.
 *
 * A merchant session (owner/manager) registers a terminal against one of its own
 * stores. The database function re-checks the role, the tenant and store ownership,
 * so even a caller that reaches this module with a forged store id gets
 * `STORE_NOT_FOUND`. The generated token is returned exactly once; only its hash is
 * persisted.
 */

export const DEFAULT_DEVICE_TTL_DAYS = 365;
export const MAX_DEVICE_TTL_DAYS = 3650;

const DEVICE_MANAGER_ROLES = new Set(["owner", "manager"]);

export function isDeviceManager(role: string): boolean {
  return DEVICE_MANAGER_ROLES.has(role);
}

export interface DeviceDto {
  id: string;
  name: string;
  storeId: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
}

export interface EnrolledDevice {
  device: DeviceDto;
  /** Returned once at enrollment. Never persisted server-side in plaintext. */
  token: string;
}

export class DeviceNotFoundError extends Error {
  constructor(message = "Device not found.") {
    super(message);
    this.name = "DeviceNotFoundError";
  }
}

export class DeviceForbiddenError extends Error {
  constructor(message = "Your role cannot manage POS devices.") {
    super(message);
    this.name = "DeviceForbiddenError";
  }
}

export class DeviceValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "DeviceValidationError";
    this.field = field;
  }
}

export class DeviceStoreNotFoundError extends Error {
  constructor(message = "Store not found in this business.") {
    super(message);
    this.name = "DeviceStoreNotFoundError";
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

  if (details.code === "P0001") {
    if (message.includes("AUTH_REQUIRED")) {
      throw new DeviceForbiddenError("Not authenticated.");
    }
    if (message.includes("FORBIDDEN")) {
      throw new DeviceForbiddenError();
    }
    if (message.includes("STORE_NOT_FOUND")) {
      throw new DeviceStoreNotFoundError();
    }
    if (message.includes("INVALID_EXPIRY")) {
      throw new DeviceValidationError("expiresAt", "Device expiry must be in the future.");
    }
  }

  throw error;
}

async function run<T>(
  sessionId: string,
  work: (db: Db) => Promise<T>,
): Promise<T> {
  try {
    return await withSession(sessionId, work);
  } catch (error) {
    return mapDatabaseError(error);
  }
}

function toIso(value: Date | string | null): string | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Validated, bounded credential lifetime in days. */
export function deviceTtlDays(): number {
  const raw = Number(process.env.DEVICE_TOKEN_TTL_DAYS ?? DEFAULT_DEVICE_TTL_DAYS);
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_DEVICE_TTL_DAYS;
  }
  return Math.min(Math.floor(raw), MAX_DEVICE_TTL_DAYS);
}

export interface EnrollDeviceInput {
  name: string;
  storeId: string;
}

export async function enrollDevice(
  sessionId: string,
  input: EnrollDeviceInput,
): Promise<EnrolledDevice> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 100) {
    throw new DeviceValidationError("name", "Device name must be 1-100 characters.");
  }
  if (!isTenantId(input.storeId)) {
    throw new DeviceValidationError("storeId", "A valid store is required.");
  }

  const token = generateDeviceToken();
  const tokenHash = hashDeviceToken(token);
  const expiresAt = new Date(Date.now() + deviceTtlDays() * 24 * 60 * 60 * 1000);

  const row = await run(sessionId, async (db) => {
    const result = await db.execute(sql`
      SELECT device_id, tenant_id, store_id, expires_at
        FROM auth.create_device(
          ${name},
          ${input.storeId}::uuid,
          ${tokenHash},
          ${expiresAt}
        )
    `);
    return (result.rows as Array<{
      device_id: string;
      tenant_id: string;
      store_id: string;
      expires_at: Date;
    }>)[0];
  });

  if (!row) {
    throw new Error("create_device returned no row");
  }

  const now = new Date().toISOString();
  return {
    device: {
      id: row.device_id,
      name,
      storeId: row.store_id,
      createdAt: now,
      expiresAt: new Date(row.expires_at).toISOString(),
      revokedAt: null,
      lastSeenAt: null,
    },
    token,
  };
}

export interface StoreOption {
  id: string;
  name: string;
}

/** Stores the caller may enroll a device against, scoped by RLS to the session tenant. */
export async function listStores(sessionId: string): Promise<StoreOption[]> {
  return withSession(sessionId, async (db) => {
    return db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(isNull(stores.deletedAt))
      .orderBy(asc(stores.name), asc(stores.id));
  });
}

export async function listDevices(sessionId: string): Promise<DeviceDto[]> {
  const rows = await run(sessionId, async (db) => {
    const result = await db.execute(sql`
      SELECT device_id, name, store_id, created_at, expires_at, revoked_at, last_seen_at
        FROM auth.list_devices()
    `);
    return result.rows as Array<{
      device_id: string;
      name: string;
      store_id: string;
      created_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
      last_seen_at: Date | null;
    }>;
  });

  return rows.map((row) => ({
    id: row.device_id,
    name: row.name,
    storeId: row.store_id,
    createdAt: new Date(row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    revokedAt: toIso(row.revoked_at),
    lastSeenAt: toIso(row.last_seen_at),
  }));
}

export async function revokeDevice(sessionId: string, deviceId: string): Promise<void> {
  if (!isTenantId(deviceId)) {
    throw new DeviceNotFoundError();
  }

  const revoked = await run(sessionId, async (db) => {
    const result = await db.execute(sql`
      SELECT auth.revoke_device(${deviceId}::uuid) AS revoked
    `);
    return (result.rows as Array<{ revoked: boolean }>)[0]?.revoked === true;
  });

  if (!revoked) {
    throw new DeviceNotFoundError();
  }
}
