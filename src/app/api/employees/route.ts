import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { employeeErrorResponse } from "@/employees/http";
import { createEmployee, EmployeeValidationError, listEmployees } from "@/employees/service";
import { validateEmployeeCreate } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/employees — tenant employee directory. POST — create an employee. */
export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    return jsonOk({ employees: await listEmployees(principal.sessionId) });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = validateEmployeeCreate(body);
  if (!validation.ok || !validation.value) {
    const field = Object.keys(validation.errors ?? {})[0] ?? "form";
    return employeeErrorResponse(
      new EmployeeValidationError(
        field,
        validation.errors?.[field] ?? "Check the employee details.",
      ),
    );
  }
  try {
    const employee = await createEmployee(principal.sessionId, validation.value);
    return jsonOk({ employee }, 201);
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
