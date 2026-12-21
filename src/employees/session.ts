import { pbkdf2, randomBytes } from "node:crypto";
import { promisify } from "node:util";

import { and, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";

import { getDummyHash, verifyPin } from "@/auth/password";
import { recordAuditEvent } from "@/audit/service";
import { withDevice, type Db, type DeviceContext } from "@/db/client";
import { shifts } from "@/db/schema";

import {
  generateEmployeeSessionToken,
  hashEmployeeSessionToken,
} from "./tokens";
import type { EmployeePinLoginInput } from "./validation";

/**
 * Online employee PIN login and employee-session resolution.
 *
 * Argon2id verification happens here, never in PostgreSQL. PostgreSQL owns the
 * attempt counter (atomic under a row lock), the lockout window, session issuance and
 * the "employee is assigned to this device's store" check.
 *
 * Offline PIN sign-in (OPEN-DECISIONS #11, approved 2026-12-21): a successful online
 * login also returns an "offline pass" for this till: a second employee session that
 * lasts OFFLINE_PASS_DAYS and a PBKDF2 verifier of the PIN (never the PIN or the
 * Argon2 hash). The till checks the PIN against the verifier only when it has no
 * internet. Passes are accepted for uploads (sales, drawers opened offline) at the
 * time they were made, never for live actions such as closing a drawer.
 */

export const OFFLINE_PASS_DAYS = 7;
export const OFFLINE_PIN_ITERATIONS = 100_000;
const pbkdf2Async = promisify(pbkdf2);

export const EMPLOYEE_PIN_MAX_ATTEMPTS = 5;
export const EMPLOYEE_PIN_LOCK_SECONDS = 5 * 60;
export const DEFAULT_EMPLOYEE_SESSION_HOURS = 12;
export const MAX_EMPLOYEE_SESSION_HOURS = 24;

export class EmployeeSessionInvalidError extends Error {
  constructor(message = "Employee sign-in is required or has expired.") {
    super(message);
    this.name = "EmployeeSessionInvalidError";
  }
}

export class EmployeePinInvalidError extends Error {
  constructor(message = "That employee or PIN is not valid for this terminal.") {
    super(message);
    this.name = "EmployeePinInvalidError";
  }
}

export class EmployeePinLockedError extends Error {
  readonly lockedUntil: string | null;

  constructor(lockedUntil: Date | string | null, message = "Too many incorrect PIN attempts. Try again later.") {
    super(message);
    this.name = "EmployeePinLockedError";
    this.lockedUntil = lockedUntil
      ? (lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil)).toISOString()
      : null;
  }
}

export class EmployeeShiftOpenError extends Error {
  constructor(message = "Close the open shift before signing out.") {
    super(message);
    this.name = "EmployeeShiftOpenError";
  }
}

export interface ResolvedEmployeeSession {
  employeeSessionId: string;
  membershipId: string;
  userId: string;
  tenantId: string;
  storeId: string;
  deviceId: string;
  role: string;
  email: string;
  displayName: string | null;
  expiresAt: string;
  revokedAt: string | null;
  offlinePass: boolean;
}

export interface EmployeeLoginResult {
  /** Returned exactly once; only its SHA-256 hash is stored. */
  employeeSessionToken: string;
  employeeSessionId: string;
  expiresAt: string;
  /** Lets this till sign the employee in without internet; see the module comment. */
  offlinePass: {
    token: string;
    sessionId: string;
    expiresAt: string;
    salt: string;
    iterations: number;
    verifier: string;
  };
  employee: {
    id: string;
    email: string;
    displayName: string | null;
    role: string;
    storeId: string;
    deviceId: string;
  };
}

interface ClaimRow {
  status: string;
  membership_id: string | null;
  user_id: string | null;
  tenant_id: string | null;
  store_id: string | null;
  role: string | null;
  email: string | null;
  display_name: string | null;
  pin_hash: string | null;
  locked_until: Date | string | null;
  attempts_remaining: number;
}

function sessionTtlHours(): number {
  const raw = Number(process.env.EMPLOYEE_SESSION_TTL_HOURS ?? DEFAULT_EMPLOYEE_SESSION_HOURS);
  if (!Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_EMPLOYEE_SESSION_HOURS;
  }
  return Math.min(Math.floor(raw), MAX_EMPLOYEE_SESSION_HOURS);
}

type LoginOutcome =
  | { kind: "ok"; result: EmployeeLoginResult }
  | { kind: "invalid"; message?: string }
  | { kind: "locked"; lockedUntil: Date | string | null };

export async function loginEmployee(
  deviceTokenHash: string,
  input: EmployeePinLoginInput,
): Promise<EmployeeLoginResult> {
  // The attempt counter must survive a failed login. `withDevice` rolls back when the
  // callback throws, so rejected logins return an outcome and throw only after COMMIT.
  const outcome = await withDevice<LoginOutcome>(deviceTokenHash, async (db, context) => {
    await db.execute(sql`SELECT auth.touch_current_device()`);

    const claimed = await db.execute(sql`
      SELECT status, membership_id, user_id, tenant_id, store_id, role, email,
             display_name, pin_hash, locked_until, attempts_remaining
        FROM auth.claim_pin_attempt(
          ${input.employeeUserId}::uuid,
          ${EMPLOYEE_PIN_MAX_ATTEMPTS},
          ${EMPLOYEE_PIN_LOCK_SECONDS}
        )
    `);
    const row = (claimed.rows as unknown as ClaimRow[])[0];
    if (row?.status === "LOCKED") {
      return { kind: "locked", lockedUntil: row.locked_until };
    }
    if (!row || row.status === "INVALID" || !row.pin_hash) {
      // Equalize the unknown-user path against a normal wrong PIN.
      await verifyPin(await getDummyHash(), input.pin);
      return { kind: "invalid" };
    }

    const valid = await verifyPin(row.pin_hash, input.pin);
    if (!valid) {
      const lockedUntil =
        row.locked_until && new Date(row.locked_until).getTime() > Date.now()
          ? row.locked_until
          : null;
      if (lockedUntil) {
        return { kind: "locked", lockedUntil };
      }
      return {
        kind: "invalid",
        message:
          row.attempts_remaining > 0
            ? `That employee or PIN is not valid. ${row.attempts_remaining} attempt${
                row.attempts_remaining === 1 ? "" : "s"
              } remaining.`
            : undefined,
      };
    }

    const token = generateEmployeeSessionToken();
    const tokenHash = hashEmployeeSessionToken(token);
    const expiresAt = new Date(Date.now() + sessionTtlHours() * 60 * 60 * 1000);

    const created = await db.execute(sql`
      SELECT employee_session_id, membership_id, user_id, tenant_id, store_id, role,
             email, display_name, expires_at
        FROM auth.create_employee_session(
          ${input.employeeUserId}::uuid,
          ${tokenHash},
          ${expiresAt.toISOString()}::timestamptz
        )
    `);
    const session = (created.rows as Array<{
      employee_session_id: string;
      membership_id: string;
      user_id: string;
      tenant_id: string;
      store_id: string;
      role: string;
      email: string;
      display_name: string | null;
      expires_at: Date | string;
    }>)[0];
    if (!session) {
      throw new EmployeeSessionInvalidError("The employee session could not be created.");
    }

    const passToken = generateEmployeeSessionToken();
    const passExpiresAt = new Date(Date.now() + OFFLINE_PASS_DAYS * 24 * 60 * 60 * 1000);
    const passRows = await db.execute(sql`
      SELECT auth.create_offline_pass(
        ${input.employeeUserId}::uuid,
        ${hashEmployeeSessionToken(passToken)},
        ${passExpiresAt.toISOString()}::timestamptz
      ) AS id
    `);
    const passSessionId = (passRows.rows as Array<{ id: string }>)[0]!.id;
    const salt = randomBytes(16).toString("hex");
    const verifier = (
      await pbkdf2Async(input.pin, Buffer.from(salt, "hex"), OFFLINE_PIN_ITERATIONS, 32, "sha256")
    ).toString("hex");

    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      storeId: context.storeId,
      actorUserId: session.user_id,
      actorType: "employee",
      action: "employee.signed_in",
      entityType: "employee_session",
      entityId: session.employee_session_id,
      metadata: { deviceId: context.deviceId, role: session.role },
    });

    return {
      kind: "ok",
      result: {
        employeeSessionToken: token,
        employeeSessionId: session.employee_session_id,
        expiresAt: (session.expires_at instanceof Date
          ? session.expires_at
          : new Date(session.expires_at)
        ).toISOString(),
        offlinePass: {
          token: passToken,
          sessionId: passSessionId,
          expiresAt: passExpiresAt.toISOString(),
          salt,
          iterations: OFFLINE_PIN_ITERATIONS,
          verifier,
        },
        employee: {
          id: session.user_id,
          email: session.email,
          displayName: session.display_name,
          role: session.role,
          storeId: session.store_id,
          deviceId: context.deviceId,
        },
      },
    };
  });

  if (outcome.kind === "locked") {
    throw new EmployeePinLockedError(outcome.lockedUntil);
  }
  if (outcome.kind === "invalid") {
    throw new EmployeePinInvalidError(outcome.message);
  }
  return outcome.result;
}

export async function resolveEmployeeSession(
  db: Db,
  tokenHash: string,
  at: Date,
): Promise<ResolvedEmployeeSession> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) {
    throw new EmployeeSessionInvalidError();
  }
  const result = await db.execute(sql`
    SELECT employee_session_id, membership_id, user_id, tenant_id, store_id, device_id,
           role, email, display_name, expires_at, revoked_at, offline_pass
      FROM auth.resolve_employee_session(${tokenHash}, ${at.toISOString()}::timestamptz)
  `);
  const row = (result.rows as Array<{
    employee_session_id: string;
    membership_id: string;
    user_id: string;
    tenant_id: string;
    store_id: string;
    device_id: string;
    role: string;
    email: string;
    display_name: string | null;
    expires_at: Date | string;
    revoked_at: Date | string | null;
    offline_pass: boolean;
  }>)[0];
  if (!row) {
    throw new EmployeeSessionInvalidError();
  }
  return {
    employeeSessionId: row.employee_session_id,
    membershipId: row.membership_id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    storeId: row.store_id,
    deviceId: row.device_id,
    role: row.role,
    email: row.email,
    displayName: row.display_name,
    expiresAt: (row.expires_at instanceof Date
      ? row.expires_at
      : new Date(row.expires_at)
    ).toISOString(),
    revokedAt: row.revoked_at
      ? (row.revoked_at instanceof Date ? row.revoked_at : new Date(row.revoked_at)).toISOString()
      : null,
    offlinePass: row.offline_pass,
  };
}

/** Live actions (open or close a drawer now, sign out) need a real online sign-in. */
export async function resolveCurrentEmployeeSession(
  db: Db,
  context: DeviceContext,
  tokenHash: string,
): Promise<ResolvedEmployeeSession> {
  const session = await resolveEmployeeSession(db, tokenHash, new Date());
  if (session.offlinePass) {
    throw new EmployeeSessionInvalidError("Sign in with your PIN while online to do this.");
  }
  if (session.tenantId !== context.tenantId || session.storeId !== context.storeId) {
    throw new EmployeeSessionInvalidError();
  }
  return session;
}

export async function signOutEmployee(
  deviceTokenHash: string,
  tokenHash: string,
): Promise<{ signedOut: boolean }> {
  return withDevice(deviceTokenHash, async (db, context) => {
    let session: ResolvedEmployeeSession | null = null;
    try {
      session = await resolveCurrentEmployeeSession(db, context, tokenHash);
    } catch (error) {
      if (error instanceof EmployeeSessionInvalidError) {
        return { signedOut: true };
      }
      throw error;
    }

    const open = await db
      .select({ id: shifts.id })
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, context.tenantId),
          eq(shifts.deviceId, context.deviceId),
          eq(shifts.employeeUserId, session.userId),
          eq(shifts.status, "open"),
        ),
      )
      .limit(1);
    if (open[0]) {
      throw new EmployeeShiftOpenError();
    }

    const revoked = await db.execute(sql`
      SELECT auth.revoke_employee_session(${tokenHash}) AS revoked
    `);
    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      storeId: context.storeId,
      actorUserId: session.userId,
      actorType: "employee",
      action: "employee.signed_out",
      entityType: "employee_session",
      entityId: session.employeeSessionId,
      metadata: { deviceId: context.deviceId },
    });
    return {
      signedOut: (revoked.rows as Array<{ revoked: boolean }>)[0]?.revoked !== false,
    };
  });
}
