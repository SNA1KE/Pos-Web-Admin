import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { employeeErrorResponse } from "@/employees/http";
import { EmployeeValidationError, resetEmployeePin } from "@/employees/service";
import { isUuid, validatePinReset } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/employees/:id/pin — set a new PIN and revoke active terminal sessions. */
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
    return jsonError("Employee not found.", 404);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = validatePinReset(body);
  if (!validation.ok || !validation.value) {
    return employeeErrorResponse(
      new EmployeeValidationError("pin", validation.errors?.pin ?? "PIN must be 4-8 digits."),
    );
  }
  try {
    await resetEmployeePin(principal.sessionId, id, validation.value.pin);
    return jsonOk({ reset: true });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
