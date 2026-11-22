import { jsonError, jsonOk } from "@/auth/http";
import { withSession } from "@/db/client";
import { getCurrentPrincipal } from "@/auth/principal";
import { saleErrorResponse } from "@/sales/http";
import { createReturn, completeReturn, rejectReturn, createVoid, createRefund, isSaleEligibleForReturn } from "@/sales/service";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/sales/return — create a new return request */
export async function POST(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "create";

  try {
    if (action === "create") {
      const body = await request.json();

      // Validate required fields
      if (!body?.saleId || !body?.employeeUserId || !body?.lineIds || !body?.quantities || !body?.reason) {
        return jsonError("saleId, employeeUserId, lineIds, quantities, and reason are required.", 400);
      }

      // Validate UUIDs
      if (!isUuid(body.saleId)) {
        return jsonError("Invalid saleId format.", 400);
      }
      if (!isUuid(body.employeeUserId)) {
        return jsonError("Invalid employeeUserId format.", 400);
      }
      if (!Array.isArray(body.lineIds) || body.lineIds.length === 0) {
        return jsonError("lineIds must be a non-empty array.", 400);
      }
      if (!Array.isArray(body.quantities) || body.quantities.length !== body.lineIds.length) {
        return jsonError("quantities array must have the same length as lineIds.", 400);
      }

      // Check sale eligibility for return
      const eligible = await withSession(principal.sessionId, (db, ctx) =>
        isSaleEligibleForReturn(db, ctx.tenantId, body.saleId, body.employeeUserId),
      );
      if (!eligible.eligible) {
        return jsonError(eligible.reason ?? "Sale not eligible for return.", 409, { reason: eligible.reason ?? "not_eligible" });
      }

      // Create the return
      const result = await createReturn(principal.sessionId, {
        saleId: body.saleId,
        employeeUserId: body.employeeUserId,
        lineIds: body.lineIds,
        quantities: body.quantities,
        reason: body.reason,
        disposition: body.disposition,
      });

      return jsonOk({
        return: result.return,
        lineDtos: result.lineDtos,
        idempotentReplay: result.idempotentReplay,
      });
    } else if (action === "complete") {
      const { returnId } = await request.json();
      if (!returnId || !isUuid(returnId)) {
        return jsonError("returnId is required and must be a valid UUID.", 400);
      }

      const result = await completeReturn(principal.sessionId, returnId, principal.userId);
      return jsonOk(result as unknown as Record<string, unknown>);
    } else if (action === "reject") {
      const { returnId, reason } = await request.json();
      if (!returnId || !isUuid(returnId)) {
        return jsonError("returnId is required and must be a valid UUID.", 400);
      }
      if (!reason) {
        return jsonError("reason is required.", 400);
      }

      const result = await rejectReturn(principal.sessionId, returnId, principal.userId, reason);
      return jsonOk(result as unknown as Record<string, unknown>);
    } else if (action === "create-refund") {
      const body = await request.json();
      if (!body?.refundMethod || !body?.amount) {
        return jsonError("refundMethod and amount are required.", 400);
      }

      const result = await createRefund(principal.sessionId, {
        refundMethod: body.refundMethod,
        amount: body.amount,
        tenderTypeFromSale: body.tenderTypeFromSale,
        reference: body.reference,
        externalResult: body.externalResult,
        returnId: body.returnId,
        saleId: body.saleId,
        shiftId: body.shiftId,
        employeeUserId: principal.userId,
      });

      return jsonOk(result as unknown as Record<string, unknown>);
    } else if (action === "create-void") {
      const { saleId, reason } = await request.json();
      if (!saleId || !isUuid(saleId)) {
        return jsonError("saleId is required and must be a valid UUID.", 400);
      }
      if (!reason) {
        return jsonError("reason is required.", 400);
      }

      const result = await createVoid(principal.sessionId, saleId, principal.userId, reason);
      return jsonOk(result);
    } else {
      return jsonError("Unknown action. Supported actions: create, complete, reject, create-refund, create-void.", 400);
    }
  } catch (error) {
    return saleErrorResponse(error);
  }
}
