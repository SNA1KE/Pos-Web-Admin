import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { isUuid } from "@/sales/validation";
import { shiftErrorResponse } from "@/shifts/http";
import { closeShiftFromAdmin, getShift, getZReport } from "@/shifts/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/z-reports { shiftId, countedCash?, note? } — owner/manager.
 *
 * An open shift is closed first through the normal close path (countedCash required);
 * a closed shift is only reported, so repeating the request never changes figures.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);

  let body: { shiftId?: unknown; countedCash?: unknown; note?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const shiftId = body?.shiftId;
  if (!isUuid(shiftId)) return jsonError("shiftId must be a valid id.", 400);

  try {
    const shift = await getShift(principal.sessionId, shiftId);
    if (shift.status === "open") {
      await closeShiftFromAdmin(principal.sessionId, shiftId, body?.countedCash, body?.note);
    }
    return jsonOk({ report: await getZReport(principal.sessionId, shiftId) });
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
