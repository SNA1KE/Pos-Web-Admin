import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { inventoryErrorResponse } from "@/inventory/http";
import { listStock } from "@/inventory/service";
import { parseStockListQuery } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/inventory/stock?storeId=&query=&lowStock=1&limit=&offset=
 *
 * Tenant- and store-scoped stock list, including zero-stock variants. The store id is
 * an authorization *subject*, not a tenant claim: the service verifies it belongs to
 * the session tenant and RLS enforces the same boundary in SQL.
 */
export async function GET(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const validation = parseStockListQuery(new URL(request.url).searchParams);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const result = await listStock(principal.sessionId, validation.value);
    return jsonOk({ ...result });
  } catch (error) {
    return inventoryErrorResponse(error);
  }
}
