import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { saleErrorResponse } from "@/sales/http";
import { getSale } from "@/sales/service";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/return/[id] — get return details */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return jsonError("Invalid return ID format.", 400);
  }

  try {
    // TODO: Implement full return detail fetch from database
    // For now, return 501 with note
    return jsonError("Get return by ID not yet implemented.", 501);
  } catch (error) {
    return saleErrorResponse(error);
  }
}