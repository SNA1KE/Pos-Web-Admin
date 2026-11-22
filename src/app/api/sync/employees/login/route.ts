import { jsonError, jsonOk } from "@/auth/http";
import {
  extractBearerToken,
  hashDeviceToken,
  looksLikeDeviceToken,
} from "@/devices/tokens";
import { employeeErrorResponse } from "@/employees/http";
import { EmployeeValidationError } from "@/employees/service";
import { loginEmployee } from "@/employees/session";
import { validateEmployeePinLogin } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sync/employees/login
 *
 * Device + employee PIN login. The device credential supplies tenant/store/device;
 * the employee id and PIN are checked against an active assignment for that store.
 * The returned employee-session token is shown once and must be sent as
 * `X-Employee-Session` on shift and sale requests.
 */
export async function POST(request: Request): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  if (!looksLikeDeviceToken(deviceToken)) {
    return jsonError("Device authentication required.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = validateEmployeePinLogin(body);
  if (!validation.ok || !validation.value) {
    const field = Object.keys(validation.errors ?? {})[0] ?? "pin";
    return employeeErrorResponse(
      new EmployeeValidationError(
        field,
        validation.errors?.[field] ?? "Check the login details.",
      ),
    );
  }

  try {
    const result = await loginEmployee(hashDeviceToken(deviceToken), validation.value);
    return jsonOk({ ...result }, 201);
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
