import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { withSession } from "@/db/client";
import { createCommissionRule, listCommissionRules } from "@/commissions/service";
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

  try {
    const rules = await withSession(principal.sessionId, (db) => listCommissionRules(db, tenantId));
    return jsonOk({ rules });
  } catch (error) {
    return commissionErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  if (principal.role !== "owner" && principal.role !== "manager") {
    return jsonError("Insufficient permissions.", 403);
  }

  let body: unknown;
  try { body = await request.json(); } catch { return jsonError("Invalid JSON.", 400); }

  const data = (body as Record<string, unknown>) || {};
  const tenantId = data.tenantId;
  const name = data.name;
  const ruleType = data.ruleType;
  const rate = data.rate;
  const currencyCode = data.currencyCode;
  const storeId = data.storeId;
  const employeeUserId = data.employeeUserId;

  if (typeof tenantId !== "string" || typeof name !== "string" || typeof ruleType !== "string" || rate === undefined || typeof currencyCode !== "string") {
    return jsonError("Missing required fields.", 400);
  }
  if (tenantId !== principal.tenantId) return jsonError("Access denied.", 403);
  if (ruleType !== "percentage" && ruleType !== "fixed") {
    return jsonError("Invalid ruleType.", 400);
  }

  try {
    const rule = await withSession(principal.sessionId, (db) =>
      createCommissionRule(
        db,
        tenantId,
        {
          name,
          ruleType,
          rate: typeof rate === "number" ? rate : Number(rate),
          currencyCode,
          storeId: typeof storeId === "string" ? storeId : null,
          employeeUserId: typeof employeeUserId === "string" ? employeeUserId : null,
        },
        principal.userId,
      ),
    );
    return jsonOk({ rule }, 201);
  } catch (error) {
    return commissionErrorResponse(error);
  }
}