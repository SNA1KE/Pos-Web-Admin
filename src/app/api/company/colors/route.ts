import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { parseColors } from "@/company/colors";
import { setCompanyColors } from "@/company/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PUT /api/company/colors `{main, background, text}`, or `{reset: true}` for the default. Owner only. */
export async function PUT(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  if (principal.role !== "owner") {
    return jsonError("Only the owner can change the colours.", 403);
  }
  const body = (await request.json().catch(() => null)) as { reset?: unknown } | null;
  const colors = body?.reset === true ? null : parseColors(body);
  if (body?.reset !== true && !colors) return jsonError("Choose all three colours.", 400);
  try {
    await setCompanyColors(principal.sessionId, colors);
    return jsonOk({ colors });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
