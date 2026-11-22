import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { employeeErrorResponse } from "@/employees/http";
import { deactivateEmployee } from "@/employees/service";
import { isUuid } from "@/employees/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/employees/:id/deactivate — revoke membership, web and employee sessions. */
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
  try {
    await deactivateEmployee(principal.sessionId, id);
    return jsonOk({ deactivated: true });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
