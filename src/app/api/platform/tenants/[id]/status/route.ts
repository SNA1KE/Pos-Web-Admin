import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { platformSetTenantStatus } from "@/db/auth-store";
import { currentPlatformSession } from "@/platform/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES = new Set(["active", "suspended", "rejected"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/platform/tenants/:id/status { status }
 * Approve (active), decline (rejected), pause (suspended) or resume (active) a company.
 * The database checks the platform session and the allowed move, and records it.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  const session = await currentPlatformSession();
  if (!session) {
    return jsonError("Sign in again.", 401);
  }

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { status?: unknown };
  if (!UUID.test(id) || typeof body.status !== "string" || !STATUSES.has(body.status)) {
    return jsonError("Invalid request.", 400);
  }

  try {
    await platformSetTenantStatus(session.sessionId, id, body.status);
    return jsonOk({ ok: true, status: body.status });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "INVALID_STATUS_CHANGE") {
      return jsonError("That change is not allowed from the company's current status.", 409);
    }
    if (message === "TENANT_NOT_FOUND") {
      return jsonError("Company not found.", 404);
    }
    if (message === "AUTH_REQUIRED") {
      return jsonError("Sign in again.", 401);
    }
    console.error("[platform] status change failed:", error);
    return jsonError("The change could not be saved.", 500);
  }
}
