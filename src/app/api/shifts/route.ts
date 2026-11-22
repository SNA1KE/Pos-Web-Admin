import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { isUuid } from "@/employees/validation";
import { shiftErrorResponse } from "@/shifts/http";
import { listShifts, type ShiftListQuery } from "@/shifts/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseInt(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : fallback;
}

/** GET /api/shifts — manager/owner shift history with reconciliation totals. */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  const params = new URL(request.url).searchParams;
  const storeId = params.get("storeId");
  const statusRaw = params.get("status");
  const status = statusRaw === "open" || statusRaw === "closed" ? statusRaw : null;
  const query: ShiftListQuery = {
    storeId: storeId && isUuid(storeId) ? storeId : null,
    status,
    from: params.get("from"),
    to: params.get("to"),
    limit: Math.min(Math.max(parseInt(params.get("limit"), 50), 1), 100),
    offset: Math.max(parseInt(params.get("offset"), 0), 0),
  };
  try {
    return jsonOk({ ...(await listShifts(principal.sessionId, query)) });
  } catch (error) {
    return shiftErrorResponse(error);
  }
}
