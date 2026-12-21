import { __withPooledClient } from "./client";

/**
 * Database access for authentication.
 *
 * Every call here goes through a `SECURITY DEFINER` function created in
 * drizzle/0003_auth_functions.sql. `pos_app` has no table privileges on schema
 * `auth`, so this is the only way in and it is intentionally a small, auditable
 * surface. Nothing in this file accepts a tenant id from a caller as authority.
 */

export interface LoginRecord {
  userId: string;
  membershipId: string;
  tenantId: string;
  role: string;
  passwordHash: string;
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  tenantId: string;
  role: string;
  expiresAt: Date;
}

export interface RegistrationResult {
  tenantId: string;
  storeId: string;
  userId: string;
  membershipId: string;
  sessionId: string;
}

export interface RegisterMerchantInput {
  email: string;
  passwordHash: string;
  tenantName: string;
  storeName: string;
  sessionExpiresAt: Date;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
}

export async function registerMerchant(input: RegisterMerchantInput): Promise<RegistrationResult> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{
      tenant_id: string;
      store_id: string;
      user_id: string;
      membership_id: string;
      session_id: string;
    }>(
      `SELECT tenant_id, store_id, user_id, membership_id, session_id
         FROM auth.register_merchant($1, $2, $3, $4, $5, $6, $7)`,
      [
        input.email,
        input.passwordHash,
        input.tenantName,
        input.storeName,
        input.sessionExpiresAt,
        input.refreshTokenHash,
        input.refreshExpiresAt,
      ],
    );

    const row = result.rows[0];
    if (!row) {
      throw new Error("register_merchant returned no row");
    }

    return {
      tenantId: row.tenant_id,
      storeId: row.store_id,
      userId: row.user_id,
      membershipId: row.membership_id,
      sessionId: row.session_id,
    };
  });
}

export async function getLoginRecord(email: string): Promise<LoginRecord | null> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{
      user_id: string;
      membership_id: string;
      tenant_id: string;
      role: string;
      password_hash: string;
    }>("SELECT user_id, membership_id, tenant_id, role, password_hash FROM auth.get_login_record($1)", [
      email,
    ]);

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      userId: row.user_id,
      membershipId: row.membership_id,
      tenantId: row.tenant_id,
      role: row.role,
      passwordHash: row.password_hash,
    };
  });
}

export async function createSession(input: {
  userId: string;
  tenantId: string;
  sessionExpiresAt: Date;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
}): Promise<string> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ session_id: string }>(
      "SELECT auth.create_session($1, $2, $3, $4, $5) AS session_id",
      [
        input.userId,
        input.tenantId,
        input.sessionExpiresAt,
        input.refreshTokenHash,
        input.refreshExpiresAt,
      ],
    );

    const sessionId = result.rows[0]?.session_id;
    if (!sessionId) {
      throw new Error("create_session returned no session id");
    }
    return sessionId;
  });
}

export async function resolveSession(sessionId: string): Promise<ResolvedSession | null> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{
      session_id: string;
      user_id: string;
      tenant_id: string;
      role: string;
      expires_at: Date;
    }>(
      "SELECT session_id, user_id, tenant_id, role, expires_at FROM auth.resolve_session($1::uuid)",
      [sessionId],
    );

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      sessionId: row.session_id,
      userId: row.user_id,
      tenantId: row.tenant_id,
      role: row.role,
      expiresAt: row.expires_at,
    };
  });
}

export type RotationStatus = "ROTATED" | "GRACE" | "REUSE" | "INVALID";

export interface RotationResult {
  status: RotationStatus;
  sessionId: string | null;
  userId: string | null;
  tenantId: string | null;
  role: string | null;
  sessionExpiresAt: Date | null;
}

export async function rotateRefresh(input: {
  oldTokenHash: string;
  newTokenHash: string;
  newRefreshExpiresAt: Date;
  graceSeconds: number;
}): Promise<RotationResult> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{
      status: RotationStatus;
      session_id: string | null;
      user_id: string | null;
      tenant_id: string | null;
      role: string | null;
      session_expires_at: Date | null;
    }>(
      `SELECT status, session_id, user_id, tenant_id, role, session_expires_at
         FROM auth.rotate_refresh($1, $2, $3, $4)`,
      [input.oldTokenHash, input.newTokenHash, input.newRefreshExpiresAt, input.graceSeconds],
    );

    const row = result.rows[0];
    if (!row) {
      return {
        status: "INVALID",
        sessionId: null,
        userId: null,
        tenantId: null,
        role: null,
        sessionExpiresAt: null,
      };
    }

    return {
      status: row.status,
      sessionId: row.session_id,
      userId: row.user_id,
      tenantId: row.tenant_id,
      role: row.role,
      sessionExpiresAt: row.session_expires_at,
    };
  });
}

export async function revokeSession(sessionId: string): Promise<boolean> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ revoked: boolean }>(
      "SELECT auth.revoke_session($1::uuid) AS revoked",
      [sessionId],
    );
    return result.rows[0]?.revoked === true;
  });
}

/** Revokes the session that owns a refresh token, for logout after the JWT expired. */
export async function revokeRefreshToken(tokenHash: string): Promise<boolean> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ revoked: boolean }>(
      "SELECT auth.revoke_refresh($1) AS revoked",
      [tokenHash],
    );
    return result.rows[0]?.revoked === true;
  });
}

/** Company sign-up request (0023): creates a 'pending' company with no usable session. */
export async function requestMerchant(input: {
  email: string;
  passwordHash: string;
  tenantName: string;
  storeName: string;
  contactName: string;
  contactPhone: string;
  note: string | null;
}): Promise<string> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ tenant_id: string }>(
      "SELECT auth.request_merchant($1, $2, $3, $4, $5, $6, $7) AS tenant_id",
      [
        input.email,
        input.passwordHash,
        input.tenantName,
        input.storeName,
        input.contactName,
        input.contactPhone,
        input.note,
      ],
    );
    return result.rows[0].tenant_id;
  });
}

// ---------------------------------------------------------------------------
// Platform (master) login. Every call goes through a SECURITY DEFINER function
// that checks the platform session itself.
// ---------------------------------------------------------------------------

export interface PlatformTenant {
  tenantId: string;
  name: string;
  status: "pending" | "active" | "suspended" | "rejected";
  createdAt: Date;
  statusChangedAt: Date | null;
  ownerEmail: string | null;
  contactName: string | null;
  contactPhone: string | null;
  signupNote: string | null;
  deviceCount: number;
}

export async function platformLoginRecord(
  email: string,
): Promise<{ platformUserId: string; passwordHash: string } | null> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ platform_user_id: string; password_hash: string }>(
      "SELECT platform_user_id, password_hash FROM auth.platform_login_record($1)",
      [email],
    );
    const row = result.rows[0];
    return row ? { platformUserId: row.platform_user_id, passwordHash: row.password_hash } : null;
  });
}

export async function platformCreateSession(userId: string, expiresAt: Date): Promise<string> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ id: string }>(
      "SELECT auth.platform_create_session($1, $2) AS id",
      [userId, expiresAt],
    );
    return result.rows[0].id;
  });
}

export async function platformResolveSession(
  sessionId: string,
): Promise<{ platformUserId: string; email: string } | null> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ platform_user_id: string; email: string }>(
      "SELECT platform_user_id, email FROM auth.platform_resolve_session($1)",
      [sessionId],
    );
    const row = result.rows[0];
    return row ? { platformUserId: row.platform_user_id, email: row.email } : null;
  });
}

export async function platformRevokeSession(sessionId: string): Promise<void> {
  await __withPooledClient((client) =>
    client.query("SELECT auth.platform_revoke_session($1)", [sessionId]),
  );
}

export async function platformListTenants(sessionId: string): Promise<PlatformTenant[]> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{
      tenant_id: string;
      name: string;
      status: PlatformTenant["status"];
      created_at: Date;
      status_changed_at: Date | null;
      owner_email: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      signup_note: string | null;
      device_count: number;
    }>("SELECT * FROM auth.platform_list_tenants($1)", [sessionId]);
    return result.rows.map((row) => ({
      tenantId: row.tenant_id,
      name: row.name,
      status: row.status,
      createdAt: row.created_at,
      statusChangedAt: row.status_changed_at,
      ownerEmail: row.owner_email,
      contactName: row.contact_name,
      contactPhone: row.contact_phone,
      signupNote: row.signup_note,
      deviceCount: row.device_count,
    }));
  });
}

export async function platformSetTenantStatus(
  sessionId: string,
  tenantId: string,
  status: string,
): Promise<void> {
  await __withPooledClient((client) =>
    client.query("SELECT auth.platform_set_tenant_status($1, $2, $3)", [sessionId, tenantId, status]),
  );
}

/** 'active', 'paused' (company not active), or null when the token is not a live till. */
export async function deviceAccountStatus(tokenHash: string): Promise<"active" | "paused" | null> {
  return __withPooledClient(async (client) => {
    const result = await client.query<{ status: "active" | "paused" | null }>(
      "SELECT auth.device_account_status($1) AS status",
      [tokenHash],
    );
    return result.rows[0]?.status ?? null;
  });
}
