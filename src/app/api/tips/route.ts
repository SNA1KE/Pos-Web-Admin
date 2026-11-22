import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { withSession } from "@/db/client";
import { listTipRecords, recordTip } from "@/commissions/service";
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
      listTipRecords(db, tenantId, filters),
    );
    return jsonOk({ tips: records });
  } catch (error) {
    return commissionErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);

  let body: unknown;
  try { body = await request.json(); } catch { return jsonError("Invalid JSON.", 400); }

  const data = (body as Record<string, unknown>) || {};
  const tenantId = data.tenantId;
  const storeId = data.storeId;
  const employeeUserId = data.employeeUserId;
  const saleId = data.saleId;
  const tenderId = data.tenderId;
  const tipAmount = data.tipAmount;
  const currencyCode = data.currencyCode;

  if (typeof tenantId !== "string") return jsonError("Access denied.", 403);
  if (tenantId !== principal.tenantId) return jsonError("Access denied.", 403);
  if (typeof storeId !== "string" || typeof employeeUserId !== "string" || typeof saleId !== "string" || typeof tenderId !== "string" || tipAmount === undefined || typeof currencyCode !== "string") {
    return jsonError("Missing required fields.", 400);
  }

  try {
    const tip = await withSession(principal.sessionId, (db) =>
      recordTip(
        db,
        tenantId,
        storeId,
        employeeUserId,
        saleId,
        tenderId,
        typeof tipAmount === "number" ? tipAmount : Number(tipAmount),
        currencyCode,
      ),
    );
    return jsonOk({ tip }, 201);
  } catch (error) {
    return commissionErrorResponse(error);
  }
}