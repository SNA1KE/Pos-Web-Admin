import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { createProduct, listProducts } from "@/catalog/service";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { parseListQuery, validateProductWrite } from "@/catalog/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/catalog/products?query=&status=active|archived|all&limit=&offset=
 *
 * Tenant-scoped list/search. The tenant is resolved from the session by the database;
 * there is no tenant id parameter to tamper with. Any authenticated member may read.
 */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const url = new URL(request.url);
  const query = parseListQuery(url.searchParams);

  try {
    const result = await listProducts(principal.sessionId, query);
    return jsonOk({ ...result });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}

/**
 * POST /api/catalog/products
 *
 * Creates the product, its variants and the `product.created` outbox event in one
 * transaction. The client cannot supply a tenant id, product id or role.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateProductWrite(body, { variantIdsRequired: false });
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const product = await createProduct(principal.sessionId, validation.value);
    return jsonOk({ product }, 201);
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
