import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { employeeErrorResponse } from "@/employees/http";
import { listAssignableStores } from "@/employees/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stores the signed-in owner/manager may assign to employees. */
export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    return jsonOk({ stores: await listAssignableStores(principal.sessionId) });
  } catch (error) {
    return employeeErrorResponse(error);
  }
}
