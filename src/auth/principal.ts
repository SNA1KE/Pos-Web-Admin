import { cache } from "react";
import { cookies } from "next/headers";

import { resolveSession, type ResolvedSession } from "@/db/auth-store";
import { verifyAccessToken } from "./tokens";

/**
 * The single server-side principal resolver.
 *
 * Order of operations is the security contract:
 *   1. Read the access token from an httpOnly cookie (never from a query parameter,
 *      body field, or arbitrary header).
 *   2. Verify the JWT signature/expiry. Failure -> unauthenticated.
 *   3. Resolve the session *from the database*: active, not revoked, not expired,
 *      joined to an active membership. Failure -> unauthenticated.
 *
 * Tenant id and role come from step 3 only. They are never read from the token, so
 * a forged or stale claim cannot change who the caller is or which tenant they reach.
 */

export const ACCESS_TOKEN_COOKIE = "pos_access_token";
export const REFRESH_TOKEN_COOKIE = "pos_refresh_token";

export interface Principal {
  readonly sessionId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly role: string;
  readonly sessionExpiresAt: Date;
}

export class UnauthenticatedError extends Error {
  constructor(message = "Not authenticated") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

function toPrincipal(session: ResolvedSession): Principal {
  return {
    sessionId: session.sessionId,
    userId: session.userId,
    tenantId: session.tenantId,
    role: session.role,
    sessionExpiresAt: session.expiresAt,
  };
}

/** Resolves the principal from an explicit token. Used by tests and non-cookie callers. */
export async function principalFromToken(token: string | null | undefined): Promise<Principal | null> {
  if (!token) {
    return null;
  }

  const claims = await verifyAccessToken(token);
  if (!claims) {
    return null;
  }

  const session = await resolveSession(claims.sessionId);
  if (!session) {
    return null;
  }

  return toPrincipal(session);
}

/**
 * Resolves the current request's principal from the access-token cookie.
 * Returns null when unauthenticated; callers decide whether that is a 401 or a redirect.
 */
// cache(): the dashboard layout and the page share one lookup per request instead of two
// database round trips.
export const getCurrentPrincipal = cache(async (): Promise<Principal | null> => {
  const store = await cookies();
  const token = store.get(ACCESS_TOKEN_COOKIE)?.value;
  return principalFromToken(token);
});

/** Same as getCurrentPrincipal(), but throws instead of returning null. */
export async function requirePrincipal(): Promise<Principal> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    throw new UnauthenticatedError();
  }
  return principal;
}
