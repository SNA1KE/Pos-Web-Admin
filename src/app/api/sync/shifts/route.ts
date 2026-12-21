import { jsonError, jsonOk } from "@/auth/http";
import {
  extractBearerToken,
  hashDeviceToken,
  looksLikeDeviceToken,
} from "@/devices/tokens";
import { employeeErrorResponse } from "@/employees/http";
import { extractEmployeeSessionToken, hashEmployeeSessionToken } from "@/employees/tokens";
import { shiftErrorResponse } from "@/shifts/http";
import {
  getCurrentShiftWithEmployeeToken,
  openShiftWithEmployeeToken,
  uploadOfflineShiftWithEmployeeToken,
} from "@/shifts/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sync/shifts — current open shift on this device.
 * POST /api/sync/shifts — open a shift with an opening float. With `shiftId` and `openedAt`
 *   it uploads a drawer the till opened without internet (idempotent by shiftId; 200 on replay).
 *
 * The employee session must belong to this device/store and the employee must still be
 * assigned. One open shift per device and per employee/store is enforced in PostgreSQL.
 */
export async function GET(request: Request): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  const employeeToken = extractEmployeeSessionToken(request);
  if (!looksLikeDeviceToken(deviceToken) || !employeeToken) {
    return jsonError("Device and employee authentication required.", 401);
  }
  try {
    const shift = await getCurrentShiftWithEmployeeToken(
      hashDeviceToken(deviceToken),
      hashEmployeeSessionToken(employeeToken),
    );
    return jsonOk({ shift });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  const employeeToken = extractEmployeeSessionToken(request);
  if (!looksLikeDeviceToken(deviceToken) || !employeeToken) {
    return jsonError("Device and employee authentication required.", 401);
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
  const { openingFloat, shiftId, openedAt } = body as {
    openingFloat?: unknown;
    shiftId?: unknown;
    openedAt?: unknown;
  };
  try {
    if (shiftId !== undefined || openedAt !== undefined) {
      const result = await uploadOfflineShiftWithEmployeeToken(
        hashDeviceToken(deviceToken),
        hashEmployeeSessionToken(employeeToken),
        { shiftId, openedAt, openingFloat },
      );
      return jsonOk({ shift: result.shift }, result.replay ? 200 : 201);
    }
    const shift = await openShiftWithEmployeeToken(
      hashDeviceToken(deviceToken),
      hashEmployeeSessionToken(employeeToken),
      openingFloat,
    );
    return jsonOk({ shift }, 201);
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
