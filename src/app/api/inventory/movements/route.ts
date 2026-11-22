import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { inventoryErrorResponse } from "@/inventory/http";
import { listMovements } from "@/inventory/service";
import { parseMovementListQuery } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/inventory/movements?storeId=&variantId=&limit=&offset= */
export async function GET(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const validation = parseMovementListQuery(new URL(request.url).searchParams);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const result = await listMovements(principal.sessionId, validation.value);
    return jsonOk({ ...result });
  } catch (error) {
    return inventoryErrorResponse(error);
  }
}
