import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import {
  completeReturn,
  createReturn,
  parseDisposition,
  parseReason,
  parseRefundMethod,
  rejectReturn,
  ReturnError,
  voidSale,
} from "@/returns/service";
import { jsonSaleError, saleErrorResponse } from "@/sales/http";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function uuid(value: unknown, field: string): string {
  if (!isUuid(value)) throw new ReturnError(`${field} must be a valid id.`, 400, "RETURN_INVALID");
  return value;
}

/**
 * POST /api/sales/return?action=create|complete|reject|void
 *
 * The actor always comes from the session; the body never names who is acting.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError("Request body must be a JSON object.", 400);
  }

  const { sessionId } = principal;
  const action = new URL(request.url).searchParams.get("action") ?? "create";
  try {
    switch (action) {
      case "create": {
        const lines: Array<{ saleLineId?: unknown; quantity?: unknown } | null> = Array.isArray(
          body.lines,
        )
          ? body.lines
          : [];
        const created = await createReturn(sessionId, {
          clientReturnId: uuid(body.clientReturnId, "clientReturnId"),
          saleId: uuid(body.saleId, "saleId"),
          reason: parseReason(body.reason),
          disposition: parseDisposition(body.disposition),
          lines: lines.map((line) => ({
            saleLineId: uuid(line?.saleLineId, "saleLineId"),
            quantity: typeof line?.quantity === "string" ? line.quantity : "",
          })),
        });
        return jsonOk({ return: created }, 201);
      }
      case "complete": {
        const reference = typeof body.reference === "string" ? body.reference.trim() : "";
        if (reference.length > 200) return jsonError("Reference is too long.", 400);
        return jsonOk({
          return: await completeReturn(sessionId, uuid(body.returnId, "returnId"), {
            refundMethod: parseRefundMethod(body.refundMethod),
            shiftId: body.shiftId ? uuid(body.shiftId, "shiftId") : null,
            reference: reference || null,
          }),
        });
      }
      case "reject":
        return jsonOk({
          return: await rejectReturn(
            sessionId,
            uuid(body.returnId, "returnId"),
            parseReason(body.reason),
          ),
        });
      case "void":
        return jsonOk({
          return: await voidSale(sessionId, uuid(body.saleId, "saleId"), parseReason(body.reason)),
        });
      default:
        return jsonError("Unknown action.", 400);
    }
  } catch (error) {
    if (error instanceof ReturnError) return jsonSaleError(error.message, error.status, error.code);
    return saleErrorResponse(error);
  }
}
