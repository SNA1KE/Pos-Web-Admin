import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { withSession } from "@/db/client";
import { getProductInventoryReport } from "@/reports/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/reports/product-inventory — product and inventory report */
export async function GET(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const { searchParams } = new URL(request.url);
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");
  const storeId = searchParams.get("storeId");

  if (!startDate || !endDate) {
    return jsonError("startDate and endDate query parameters are required.", 400);
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return jsonError("Invalid date format for startDate or endDate.", 400);
  }

  try {
    const report = await withSession(principal.sessionId, (db, ctx) =>
      getProductInventoryReport(db, ctx.tenantId, storeId, start, end, 0),
    );

    return jsonOk(report);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Unknown error.", 500);
  }
}