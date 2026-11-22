import { jsonError, jsonOk } from "@/auth/http";
import {
  extractBearerToken,
  hashDeviceToken,
  looksLikeDeviceToken,
} from "@/devices/tokens";
import { extractEmployeeSessionToken, hashEmployeeSessionToken } from "@/employees/tokens";
import { shiftErrorResponse } from "@/shifts/http";
import { closeShiftWithEmployeeToken } from "@/shifts/service";
import { isUuid } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/sync/shifts/:id/close
 *
 * The employee counts the drawer. Expected cash and variance are computed server-side
 * from the linked cash tenders and change; the terminal cannot submit them. Closing
 * revokes the employee session.
 */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  const employeeToken = extractEmployeeSessionToken(request);
  if (!looksLikeDeviceToken(deviceToken) || !employeeToken) {
    return jsonError("Device and employee authentication required.", 401);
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
  if (!body || typeof body !== "object") {
    return jsonError("Request body must be an object.", 400);
  }
  const candidate = body as { countedCash?: unknown; note?: unknown };

  try {
    const shift = await closeShiftWithEmployeeToken(
      hashDeviceToken(deviceToken),
      hashEmployeeSessionToken(employeeToken),
      id,
      candidate.countedCash,
      candidate.note,
    );
    return jsonOk({ shift });
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
