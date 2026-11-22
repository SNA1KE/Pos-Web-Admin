import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { saleErrorResponse } from "@/sales/http";
import { listSales } from "@/sales/service";
import { parseSaleListQuery } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/sales?storeId=&query=&status=&from=&to=&limit=&offset= */
export async function GET(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const validation = parseSaleListQuery(new URL(request.url).searchParams);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const result = await listSales(principal.sessionId, validation.value);
    return jsonOk({ ...result });
  } catch (error) {
    return saleErrorResponse(error);
  }
}
