import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { getReturn, ReturnError } from "@/returns/service";
import { jsonSaleError, saleErrorResponse } from "@/sales/http";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales/return/[id] — return details with lines and refunds. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const { id } = await context.params;
  if (!isUuid(id)) return jsonError("Return not found.", 404);
  try {
    return jsonOk({ return: await getReturn(principal.sessionId, id) });
  } catch (error) {
    if (error instanceof ReturnError) return jsonSaleError(error.message, error.status, error.code);
    return saleErrorResponse(error);
  }
}
