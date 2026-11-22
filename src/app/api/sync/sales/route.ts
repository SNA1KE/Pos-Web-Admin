import { jsonError, jsonOk } from "@/auth/http";
import { hashDeviceToken, looksLikeDeviceToken, extractBearerToken } from "@/devices/tokens";
import {
  extractEmployeeSessionToken,
  hashEmployeeSessionToken,
} from "@/employees/tokens";
import { jsonSaleError, saleErrorResponse } from "@/sales/http";
import { createSaleFromDevice } from "@/sales/service";
import { validateSale } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sync/sales
 *
 * Device-authenticated, idempotent sale submission. The tenant, store and device come
 * from the bearer credential. `clientSaleId` is the idempotency key:
 *   - same key + same canonical request -> 200 with the original sale;
 *   - same key + different request -> 409 IDEMPOTENCY_CONFLICT, no side effects;
 *   - new key -> 201 after sale/lines/tenders/inventory/outbox commit atomically.
 *
 * A stale offline catalog price is rejected with PRICE_CHANGED rather than trusted.
 */
export async function POST(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  const employeeToken = extractEmployeeSessionToken(request);
  if (!looksLikeDeviceToken(token) || !employeeToken) {
    return jsonSaleError("Device and employee authentication required.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateSale(body);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const result = await createSaleFromDevice(
      hashDeviceToken(token),
      hashEmployeeSessionToken(employeeToken),
      validation.value,
    );
    return jsonOk({ ...result }, result.idempotentReplay ? 200 : 201);
  } catch (error) {
    return saleErrorResponse(error);
  }
}
