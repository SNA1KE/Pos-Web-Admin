import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { saleErrorResponse } from "@/sales/http";
import { listSaleStores, updateCheckoutSettings } from "@/sales/service";
import { validateCheckoutSettings } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/settings — stores and their explicit checkout configuration. */
export async function GET(): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  try {
    const result = await listSaleStores(principal.sessionId);
    return jsonOk({ ...result, canManage: principal.role === "owner" || principal.role === "manager" });
  } catch (error) {
    return saleErrorResponse(error);
  }
}

/** PUT /api/sales/settings — owner/manager sets currency and tax policy for one store. */
export async function PUT(request: Request): Promise<Response> {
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

  const validation = validateCheckoutSettings(body);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const settings = await updateCheckoutSettings(principal.sessionId, validation.value);
    return jsonOk({ settings });
  } catch (error) {
    return saleErrorResponse(error);
  }
}
