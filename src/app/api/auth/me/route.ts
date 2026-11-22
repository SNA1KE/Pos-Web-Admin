import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/auth/me
 *
 * Returns the principal the server actually resolved: the token identifies a session,
 * and the session row supplies the tenant and role. A revoked, expired or forged token
 * yields 401 before any tenant data is touched.
 */
export async function GET(): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  return jsonOk({
    user: {
      id: principal.userId,
      tenantId: principal.tenantId,
      role: principal.role,
    },
    session: {
      expiresAt: principal.sessionExpiresAt.toISOString(),
    },
  });
}
