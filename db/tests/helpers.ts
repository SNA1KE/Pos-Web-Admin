import { Pool, type PoolClient } from "pg";

import { hashPin } from "../../src/auth/password";

/** PIN used by seeded owners in OPS-01 tests. */
export const TEST_PIN = "2468";

/**
 * Test helpers.
 *
 * Two pools, deliberately distinct:
 *  - app pool   -> pos_app   (subject to RLS; used for isolation assertions)
 *  - owner pool -> pos_migrator (fixtures + catalog assertions)
 *
 * Tier 2 context: tenant access is granted by a real `auth.sessions` row joined to an
 * active membership, not by a tenant id the caller names. `stores` has FORCE RLS, so
 * even the owner needs a resolvable session to insert. Fixtures therefore create
 * genuine sessions and go through the same function the application uses, which is
 * stronger than seeding with a bypass.
 */

export const APP_URL = process.env.TEST_DATABASE_URL;
export const OWNER_URL = process.env.TEST_DIRECT_DATABASE_URL;

export const hasDatabaseConfig = Boolean(APP_URL && OWNER_URL);

export const TENANT_A = "11111111-1111-4111-8111-111111111111";
export const TENANT_B = "22222222-2222-4222-8222-222222222222";

export const STORE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const STORE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

export const USER_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const USER_B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

export const SESSION_A = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
export const SESSION_B = "ffffffff-ffff-4fff-8fff-ffffffffffff";

/** A password hash that is syntactically valid but matches nothing in tests. */
export const FIXTURE_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$0000000000000000000000000000000000000000000";

export function createAppPool(max = 1): Pool {
  if (!APP_URL) throw new Error("TEST_DATABASE_URL is required");
  return new Pool({ connectionString: APP_URL, max, application_name: "pos-tests-app" });
}

export function createOwnerPool(max = 2): Pool {
  if (!OWNER_URL) throw new Error("TEST_DIRECT_DATABASE_URL is required");
  return new Pool({ connectionString: OWNER_URL, max, application_name: "pos-tests-owner" });
}

/** Runs `work` as the owner with a real session in context, so FORCE RLS permits writes. */
export async function asOwnerWithSession<T>(
  owner: Pool,
  sessionId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await owner.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.session_id', $1, true)", [sessionId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore: original error is the meaningful one
    }
    throw error;
  } finally {
    client.release();
  }
}

export interface SeededSessions {
  sessionA: string;
  sessionB: string;
}

/**
 * Resets and seeds a deterministic baseline: two tenants, one user and owner
 * membership each, a live session each, and one store each.
 * TRUNCATE is unaffected by RLS and the owner holds the TRUNCATE privilege.
 */
export async function seedBaseline(owner: Pool): Promise<SeededSessions> {
  await owner.query(
    "TRUNCATE TABLE auth.devices, auth.employee_sessions, auth.employee_stores, audit_events, shift_events, shifts, auth.refresh_tokens, auth.sessions, auth.memberships, auth.users, inventory_movements, inventory_adjustments, inventory_balances, product_variants, products, outbox_events, sync_counters, stores, tenants CASCADE",
  );

  const pinHash = await hashPin(TEST_PIN);

  await owner.query("INSERT INTO tenants (id, name) VALUES ($1, $2), ($3, $4)", [
    TENANT_A,
    "Tenant A",
    TENANT_B,
    "Tenant B",
  ]);

  await owner.query(
    `INSERT INTO auth.users (id, email, password_hash)
     VALUES ($1, $2, $3), ($4, $5, $6)`,
    [
      USER_A,
      "owner-a@example.test",
      FIXTURE_PASSWORD_HASH,
      USER_B,
      "owner-b@example.test",
      FIXTURE_PASSWORD_HASH,
    ],
  );

  await owner.query(
    `INSERT INTO auth.memberships (tenant_id, user_id, role, pin_hash, pin_updated_at)
     VALUES ($1, $2, 'owner', $5, now()), ($3, $4, 'owner', $5, now())`,
    [TENANT_A, USER_A, TENANT_B, USER_B, pinHash],
  );

  await owner.query(
    `INSERT INTO auth.sessions (id, user_id, tenant_id, expires_at)
     VALUES ($1, $2, $3, now() + interval '1 day'),
            ($4, $5, $6, now() + interval '1 day')`,
    [SESSION_A, USER_A, TENANT_A, SESSION_B, USER_B, TENANT_B],
  );

  await asOwnerWithSession(owner, SESSION_A, (client) =>
    client.query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, $3)", [
      STORE_A,
      TENANT_A,
      "Store A1",
    ]),
  );

  await asOwnerWithSession(owner, SESSION_B, (client) =>
    client.query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, $3)", [
      STORE_B,
      TENANT_B,
      "Store B1",
    ]),
  );

  await owner.query(
    `INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
     VALUES ($1, $2, $3, $2), ($4, $5, $6, $5)`,
    [TENANT_A, USER_A, STORE_A, TENANT_B, USER_B, STORE_B],
  );

  return { sessionA: SESSION_A, sessionB: SESSION_B };
}

/**
 * Creates an extra user + membership + session for a tenant and returns the session
 * id. Used by tests that need a second identity (e.g. revoked sessions).
 */
export async function createSessionFor(
  owner: Pool,
  options: {
    tenantId: string;
    email: string;
    sessionId: string;
    userId: string;
    role?: string;
    expiresAt?: string;
    revoked?: boolean;
  },
): Promise<string> {
  await owner.query("INSERT INTO auth.users (id, email, password_hash) VALUES ($1, $2, $3)", [
    options.userId,
    options.email,
    FIXTURE_PASSWORD_HASH,
  ]);
  await owner.query("INSERT INTO auth.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)", [
    options.tenantId,
    options.userId,
    options.role ?? "owner",
  ]);
  await owner.query(
    `INSERT INTO auth.sessions (id, user_id, tenant_id, expires_at, revoked_at)
     VALUES ($1, $2, $3, COALESCE($4::timestamptz, now() + interval '1 day'), $5::timestamptz)`,
    [
      options.sessionId,
      options.userId,
      options.tenantId,
      options.expiresAt ?? null,
      options.revoked ? new Date().toISOString() : null,
    ],
  );

  return options.sessionId;
}

export interface PgError extends Error {
  code?: string;
}

/**
 * Drizzle wraps driver errors (DrizzleQueryError), so the SQLSTATE lives on a
 * `cause` in the chain rather than on the thrown object.
 */
function findPgCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Asserts the callback rejects with a PostgreSQL error of the given SQLSTATE. */
export async function expectPgError(
  action: () => Promise<unknown>,
  code: string,
): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    const actual = findPgCode(error);
    if (actual !== code) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`expected SQLSTATE ${code}, received ${actual ?? "<none>"}: ${message}`);
    }
    return error;
  }
  throw new Error(`expected SQLSTATE ${code}, but the statement succeeded`);
}

/** Reads the SQLSTATE from a wrapped driver error, or undefined. */
export function pgCodeOf(error: unknown): string | undefined {
  return findPgCode(error);
}
