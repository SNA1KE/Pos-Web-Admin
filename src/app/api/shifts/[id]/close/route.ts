import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { isUuid } from "@/employees/validation";
import { shiftErrorResponse } from "@/shifts/http";
import { closeShiftFromAdmin } from "@/shifts/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/shifts/:id/close — manager/owner close for an abandoned drawer.
 * Counted cash is required; expected cash/variance are always server-computed.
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
  if (!isUuid(id)) {
    return jsonError("Shift not found.", 404);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const candidate = (body ?? {}) as { countedCash?: unknown; note?: unknown };
  try {
    const shift = await closeShiftFromAdmin(
      principal.sessionId,
      id,
      candidate.countedCash,
      candidate.note,
    );
    return jsonOk({ shift });
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
