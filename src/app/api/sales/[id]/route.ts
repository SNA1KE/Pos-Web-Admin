import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { saleErrorResponse } from "@/sales/http";
import { getSale } from "@/sales/service";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/sales/:id — tenant-scoped sale detail with immutable line snapshots. */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const { id } = await context.params;
  if (!isUuid(id)) {
    return jsonError("Sale not found.", 404);
  }

  try {
    const sale = await getSale(principal.sessionId, id);
    return jsonOk({ sale });
  } catch (error) {
    return saleErrorResponse(error);
  }
}
