import { jsonError, jsonOk } from "@/auth/http";
import {
  extractBearerToken,
  hashDeviceToken,
  looksLikeDeviceToken,
} from "@/devices/tokens";
import { employeeErrorResponse } from "@/employees/http";
import { signOutEmployee } from "@/employees/session";
import {
  extractEmployeeSessionToken,
  hashEmployeeSessionToken,
} from "@/employees/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sync/employees/logout
 *
 * Revokes the employee session on this device. An open shift blocks sign-out so a
 * drawer cannot be abandoned; closing the shift already revokes the token.
 */
export async function POST(request: Request): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  const employeeToken = extractEmployeeSessionToken(request);
  if (!looksLikeDeviceToken(deviceToken) || !employeeToken) {
    return jsonError("Device and employee authentication required.", 401);
  }

  try {
    const result = await signOutEmployee(
      hashDeviceToken(deviceToken),
      hashEmployeeSessionToken(employeeToken),
    );
    return jsonOk(result);
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
