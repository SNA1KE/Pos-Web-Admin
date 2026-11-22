import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { inventoryErrorResponse } from "@/inventory/http";
import { recordAdjustment } from "@/inventory/service";
import { validateAdjustment } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/inventory/adjustments
 *
 * Records one immutable movement and updates the balance in the same transaction.
 * `idempotencyKey` is a client-generated UUID; retries with the same key/body return
 * the original movement instead of applying it twice.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateAdjustment(body);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const result = await recordAdjustment(principal.sessionId, validation.value);
    return jsonOk({ ...result }, result.idempotentReplay ? 200 : 201);
  } catch (error) {
    return inventoryErrorResponse(error);
  }
}
