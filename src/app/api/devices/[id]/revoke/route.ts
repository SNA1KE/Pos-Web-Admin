import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { isTenantId } from "@/db";
import { deviceErrorResponse } from "@/devices/http";
import { revokeDevice } from "@/devices/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/devices/:id/revoke
 *
 * Revokes the credential immediately. The next sync attempt resolves to no device and
 * is rejected with 401. Revocation is idempotent; a foreign or unknown id is 404 so it
 * cannot be probed across tenants.
 */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const { id } = await context.params;
  if (!isTenantId(id)) {
    return jsonError("Device not found.", 404);
  }

  try {
    await revokeDevice(principal.sessionId, id);
    return jsonOk({ revoked: true });
  } catch (error) {
    return deviceErrorResponse(error);
  }
}
