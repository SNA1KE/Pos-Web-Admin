import { AsyncLocalStorage } from "node:async_hooks";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";

import * as schema from "./schema";

/**
 * The ONLY module in the application that may import `pg`.
 *
 * Tenant isolation is enforced by PostgreSQL RLS. The policies resolve the tenant
 * through `pos.current_tenant_id()`, which under Tier 2 does not read a caller-
 * supplied tenant id at all: it validates a session id against `auth.sessions`
 * (active, not revoked) joined to an active `auth.memberships` row, and returns the
 * tenant from that database state.
 *
 * Consequences that shape this file:
 *  - A tenant can no longer be *named*, only *proven*. Setting any client-visible
 *    value (query param, body field, header, or even the raw `app.session_id` GUC)
 *    to a tenant id does nothing; only a real session row grants access.
 *  - The session id is therefore the only thing `withSession()` accepts, and it is
 *    always resolved again by the database before any query runs.
 *  - `pos_app` holds no privileges on schema `auth`, so it cannot enumerate or
 *    forge sessions. See drizzle/0003_auth_functions.sql.
 *
 * The pool is never exported, and ESLint blocks `pg` imports outside `src/db`.
 */

export type Db = NodePgDatabase<typeof schema>;

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantContextError";
  }
}

/** Raised when a session id cannot be resolved to an active session + membership. */
export class SessionInvalidError extends Error {
  constructor(message = "Session is missing, expired or revoked") {
    super(message);
    this.name = "SessionInvalidError";
  }
}

/** Raised when a device token cannot be resolved to an active tenant+store device. */
export class DeviceInvalidError extends Error {
  constructor(message = "Device credential is missing, expired or revoked") {
    super(message);
    this.name = "DeviceInvalidError";
  }
}

export interface DeviceContext {
  readonly deviceId: string;
  readonly tenantId: string;
  readonly storeId: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_POOL_MAX = 5;

/**
 * Verifying that the transaction-local setting is cleared after COMMIT costs one
 * extra round trip, so it is on outside production. It catches a regression from
 * `set_config(..., true)` to session-scoped `SET`, which would leak one session's
 * context into the next request on the same pooled connection.
 */
const VERIFY_CONTEXT_AFTER_COMMIT =
  process.env.NODE_ENV !== "production" && process.env.POS_DB_VERIFY_CONTEXT !== "false";

export interface SessionContext {
  readonly sessionId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly role: string;
}

interface ActiveTransaction {
  readonly sessionId: string;
  readonly db: Db;
  readonly client: PoolClient;
  readonly context: SessionContext;
}

/** Detects re-entrant `withSession()` calls, which would otherwise silently lose context. */
const activeTransaction = new AsyncLocalStorage<ActiveTransaction>();

let pool: Pool | null = null;
let connectionAcquisitions = 0;

export function isTenantId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function assertValidTenantId(tenantId: unknown): asserts tenantId is string {
  if (!isTenantId(tenantId)) {
    // Never fall back to a default tenant. A missing tenant must fail loudly here,
    // before a connection is acquired, rather than becoming "no rows" downstream.
    throw new TenantContextError("A valid tenant UUID is required");
  }
}

function getPool(): Pool {
  if (pool) {
    return pool;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new TenantContextError("DATABASE_URL is not configured; refusing to open a database connection");
  }

  const max = Number(process.env.DATABASE_POOL_MAX ?? DEFAULT_POOL_MAX);
  if (!Number.isInteger(max) || max < 1) {
    throw new TenantContextError("DATABASE_POOL_MAX must be a positive integer");
  }

  pool = new Pool({
    connectionString,
    max,
    application_name: "pos-web-admin",
  });

  return pool;
}

/**
 * Acquires a pooled connection with no tenant context.
 *
 * Exported for `src/db/auth-store.ts` only (it is deliberately NOT re-exported from
 * `src/db/index.ts`). It is safe for the auth functions because they are the
 * privileged, reviewed entry points; it is unsafe for tenant table access, which
 * would simply return zero rows under RLS.
 */
export async function __withPooledClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  connectionAcquisitions += 1;
  const client = await getPool().connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/**
 * Creates a Drizzle client bound to the shared schema for a pooled connection.
 * Centralized here so no other module needs to import `drizzle-orm/node-postgres`.
 */
export function createDrizzle(client: PoolClient) {
  return drizzle(client, { schema });
}

/**
 * Runs `work` inside a single transaction whose session context is proven by the
 * database.
 *
 * The setting uses the transaction-local form of `set_config`, so it is discarded
 * by COMMIT/ROLLBACK and a pooled connection is never handed back dirty.
 */
export async function withSession<T>(
  sessionId: string,
  work: (db: Db, context: SessionContext) => Promise<T>,
): Promise<T> {
  if (!isTenantId(sessionId)) {
    throw new SessionInvalidError("A valid session id is required");
  }

  const active = activeTransaction.getStore();
  if (active) {
    if (active.sessionId !== sessionId) {
      throw new TenantContextError(
        "withSession() was called for a different session inside an active transaction",
      );
    }

    return work(active.db, active.context);
  }

  connectionAcquisitions += 1;
  const client = await getPool().connect();
  let committed = false;

  try {
    await client.query("BEGIN");

    // is_local = true -> scoped to this transaction. Never use session-scoped SET.
    await client.query("SELECT set_config('app.session_id', $1, true)", [sessionId]);

    // Resolve through the database. A forged/expired/revoked id yields no row.
    const resolved = await client.query<{
      session_id: string;
      user_id: string;
      tenant_id: string;
      role: string;
    }>("SELECT session_id, user_id, tenant_id, role FROM auth.resolve_session($1::uuid)", [
      sessionId,
    ]);

    const row = resolved.rows[0];
    if (!row) {
      throw new SessionInvalidError();
    }

    // Prove the policy function agrees with the resolved context before any real
    // query runs. If it returns NULL this throws instead of silently reading nothing.
    const established = await client.query<{ established: boolean }>(
      "SELECT pos.current_tenant_id() = $1::uuid AS established",
      [row.tenant_id],
    );
    if (established.rows[0]?.established !== true) {
      throw new TenantContextError("Tenant context could not be established for this session");
    }

    const context: SessionContext = {
      sessionId: row.session_id,
      userId: row.user_id,
      tenantId: row.tenant_id,
      role: row.role,
    };

    const db = drizzle(client, { schema });
    const result = await activeTransaction.run({ sessionId, db, client, context }, () =>
      work(db, context),
    );

    await client.query("COMMIT");
    committed = true;

    if (VERIFY_CONTEXT_AFTER_COMMIT) {
      const cleared = await client.query<{ cleared: boolean }>(
        "SELECT pos.current_session_id() IS NULL AS cleared",
      );
      if (cleared.rows[0]?.cleared !== true) {
        throw new TenantContextError("Session context survived COMMIT; refusing to reuse the connection");
      }
    }

    return result;
  } catch (error) {
    if (!committed) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The original error is the useful one; a failed ROLLBACK is reported by the pool.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Runs `work` inside one transaction whose tenant context is proven by a device
 * credential rather than a human session.
 *
 * The token hash is SHA-256 of an opaque bearer token. It is placed in a
 * transaction-local setting; `auth.resolve_device()` returns the device row only if
 * the hash matches an active, non-revoked, non-expired device whose store is still
 * live. The policy function is then cross-checked against that result, exactly like
 * `withSession()`. A stale, revoked or forged token yields no row -> 401, never a
 * guessed tenant.
 *
 * The device branch is read-only in application code (catalog sync). RLS still
 * enforces the tenant for any statement, and the device token cannot name a tenant
 * or store: both come from the database row.
 */
export async function withDevice<T>(
  tokenHash: string,
  work: (db: Db, context: DeviceContext) => Promise<T>,
  options?: { isolationLevel?: "READ COMMITTED" | "REPEATABLE READ" | "SERIALIZABLE" },
): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
    throw new DeviceInvalidError("A valid device credential is required");
  }

  const active = activeTransaction.getStore();
  if (active) {
    // A device sync must never inherit a human session's transaction.
    throw new TenantContextError("withDevice() cannot run inside an active session transaction");
  }

  connectionAcquisitions += 1;
  const client = await getPool().connect();
  let committed = false;

  try {
    const isolation = options?.isolationLevel ?? "READ COMMITTED";
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    await client.query("SELECT set_config('app.device_token_hash', $1, true)", [tokenHash]);

    const resolved = await client.query<{
      device_id: string;
      tenant_id: string;
      store_id: string;
    }>("SELECT device_id, tenant_id, store_id FROM auth.resolve_device($1)", [tokenHash]);

    const row = resolved.rows[0];
    if (!row) {
      throw new DeviceInvalidError();
    }

    const established = await client.query<{ tenant_ok: boolean; device_ok: boolean }>(
      `SELECT pos.current_tenant_id() = $1::uuid AS tenant_ok,
              pos.current_device_id() = $2::uuid AS device_ok`,
      [row.tenant_id, row.device_id],
    );
    if (established.rows[0]?.tenant_ok !== true || established.rows[0]?.device_ok !== true) {
      throw new TenantContextError("Device context could not be established");
    }

    const context: DeviceContext = {
      deviceId: row.device_id,
      tenantId: row.tenant_id,
      storeId: row.store_id,
    };

    const db = drizzle(client, { schema });
    const result = await work(db, context);

    await client.query("COMMIT");
    committed = true;

    if (VERIFY_CONTEXT_AFTER_COMMIT) {
      const cleared = await client.query<{ cleared: boolean }>(
        "SELECT pos.current_tenant_id() IS NULL AS cleared",
      );
      if (cleared.rows[0]?.cleared !== true) {
        throw new TenantContextError("Device context survived COMMIT; refusing to reuse the connection");
      }
    }

    return result;
  } catch (error) {
    if (!committed) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The original error is the useful one.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Closes the pool. Intended for process shutdown and tests. */
export async function closePool(): Promise<void> {
  const current = pool;
  pool = null;
  if (current) {
    await current.end();
  }
}

/**
 * Test-only introspection. It exposes counters, never a client, so tests cannot
 * use it to bypass `withSession()`.
 */
export function __poolSnapshot(): {
  acquisitions: number;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
} {
  return {
    acquisitions: connectionAcquisitions,
    totalCount: pool?.totalCount ?? 0,
    idleCount: pool?.idleCount ?? 0,
    waitingCount: pool?.waitingCount ?? 0,
  };
}
