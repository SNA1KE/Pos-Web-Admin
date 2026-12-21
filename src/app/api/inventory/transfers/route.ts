import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { closeTransfer, listTransfers, sendTransfer, TransferError } from "@/inventory/transfers";
import { isUuid } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorResponse(error: unknown): Response {
  if (error instanceof TransferError) return jsonError(error.message, error.status);
  if (error instanceof SessionInvalidError) return jsonError("Not authenticated.", 401);
  throw error;
}

export async function GET(): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  try {
    return jsonOk({ transfers: await listTransfers(principal.sessionId) });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * POST /api/inventory/transfers
 * Send: `{id, fromStoreId, toStoreId, sku, quantity, note?}`.
 * Close: `{id, outcome: "received" | "cancelled"}`.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await getCurrentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !isUuid(body.id)) return jsonError("A valid transfer id is required.", 400);
  try {
    if (body.outcome !== undefined) {
      if (body.outcome !== "received" && body.outcome !== "cancelled") {
        return jsonError("Outcome must be received or cancelled.", 400);
      }
      return jsonOk({ transfer: await closeTransfer(principal.sessionId, body.id, body.outcome) });
    }
    if (!isUuid(body.fromStoreId) || !isUuid(body.toStoreId)) {
      return jsonError("Choose both stores.", 400);
    }
    if (typeof body.sku !== "string" || !body.sku.trim()) return jsonError("Enter a SKU.", 400);
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > 1000) return jsonError("The note is too long.", 400);
    const transfer = await sendTransfer(principal.sessionId, {
      id: body.id,
      fromStoreId: body.fromStoreId,
      toStoreId: body.toStoreId,
      sku: body.sku,
      quantity: typeof body.quantity === "string" ? body.quantity : "",
      note: note || null,
    });
    return jsonOk({ transfer }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
