import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { withSession } from "@/db/client";
import { listCommissionRecords } from "@/commissions/service";
import { commissionErrorResponse } from "@/commissions/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);

  const url = new URL(request.url);
  const tenantId = url.searchParams.get("tenantId");
  if (!tenantId) return jsonError("tenantId required.", 400);
  if (tenantId !== principal.tenantId) return jsonError("Access denied.", 403);

  const filters = {
    employeeUserId: url.searchParams.get("employeeUserId") || undefined,
    storeId: url.searchParams.get("storeId") || undefined,
    saleId: url.searchParams.get("saleId") || undefined,
  };

  try {
    const records = await withSession(principal.sessionId, (db) =>
      listCommissionRecords(db, tenantId, filters),
    );
    return jsonOk({ records });
  } catch (error) {
    return commissionErrorResponse(error);
  }
}