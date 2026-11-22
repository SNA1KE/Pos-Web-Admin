import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { getProduct, updateProduct } from "@/catalog/service";
import { validateProductWrite } from "@/catalog/validation";
import { isTenantId } from "@/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * An id that is not even a UUID cannot identify a product, so it is answered with the
 * same 404 as a well-formed id that belongs to another tenant. This keeps the response
 * identical and avoids a 500 from a cast error.
 */
async function readId(context: RouteContext): Promise<string | null> {
  const { id } = await context.params;
  return isTenantId(id) ? id : null;
}

/** GET /api/catalog/products/:id — tenant-scoped, readable by any member. */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const id = await readId(context);
  if (!id) {
    return jsonError("Product not found.", 404);
  }

  try {
    const product = await getProduct(principal.sessionId, id);
    return jsonOk({ product });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}

/**
 * PATCH /api/catalog/products/:id
 *
 * Replaces the product's editable fields and its active variant set. Variants present
 * in the payload are created/updated; active variants omitted from the payload are
 * archived (never deleted). At least one active variant is required by validation.
 * The update and the `product.updated` event commit together.
 */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const id = await readId(context);
  if (!id) {
    return jsonError("Product not found.", 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateProductWrite(body, { variantIdsRequired: true });
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const product = await updateProduct(principal.sessionId, id, validation.value);
    return jsonOk({ product });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
