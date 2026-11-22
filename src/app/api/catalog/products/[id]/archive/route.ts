import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { archiveProduct } from "@/catalog/service";
import { isTenantId } from "@/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/catalog/products/:id/archive
 *
 * Archives the product (visible, reversible state) and emits `product.archived` in the
 * same transaction. Idempotent: repeating the request returns unchanged data and does
 * not append a second event. Nothing is deleted; `pos_app` has no DELETE privilege.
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
    return jsonError("Product not found.", 404);
  }

  try {
    const product = await archiveProduct(principal.sessionId, id);
    return jsonOk({ product });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
