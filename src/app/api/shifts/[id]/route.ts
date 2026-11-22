import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { isUuid } from "@/employees/validation";
import { shiftErrorResponse } from "@/shifts/http";
import { getShift } from "@/shifts/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/shifts/:id — immutable shift summary plus open/close events. */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  const { id } = await context.params;
  if (!isUuid(id)) {
    return jsonError("Shift not found.", 404);
  }
  try {
    return jsonOk({ shift: await getShift(principal.sessionId, id) });
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
