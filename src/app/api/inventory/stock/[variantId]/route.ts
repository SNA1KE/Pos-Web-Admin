import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { inventoryErrorResponse } from "@/inventory/http";
import { getStockItem } from "@/inventory/service";
import { isUuid } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ variantId: string }>;
}

/** GET /api/inventory/stock/:variantId?storeId= — current stock for one variant. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const { variantId } = await context.params;
  if (!isUuid(variantId)) {
    return jsonError("Product variant not found.", 404);
  }

  const storeId = new URL(request.url).searchParams.get("storeId");
  if (!isUuid(storeId)) {
    return jsonError("A valid store is required.", 400, { storeId: "Select a valid store." });
  }

  try {
    const stock = await getStockItem(principal.sessionId, storeId, variantId);
    return jsonOk({ stock });
  } catch (error) {
    return inventoryErrorResponse(error);
  }
}
