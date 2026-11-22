import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { employeeErrorResponse } from "@/employees/http";
import { EmployeeValidationError, updateEmployee } from "@/employees/service";
import { isUuid, validateEmployeeUpdate } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** PATCH /api/employees/:id — update name, role and store assignments. */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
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
  const validation = validateEmployeeUpdate(body);
  if (!validation.ok || !validation.value) {
    const field = Object.keys(validation.errors ?? {})[0] ?? "form";
    return employeeErrorResponse(
      new EmployeeValidationError(field, validation.errors?.[field] ?? "Check the employee details."),
    );
  }
  try {
    const employee = await updateEmployee(principal.sessionId, id, validation.value);
    return jsonOk({ employee });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
