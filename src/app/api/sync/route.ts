import { jsonError, jsonOk } from "@/auth/http";
import { hashDeviceToken, looksLikeDeviceToken, extractBearerToken } from "@/devices/tokens";
import { hashEmployeeSessionToken } from "@/employees/tokens";
import { createSaleFromDevice } from "@/sales/service";
import { saleErrorResponse } from "@/sales/http";
import { validateSale } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BATCH_SIZE = 50;

interface SyncPushItem {
  sale: unknown;
  employeeSessionToken: string;
}

interface SyncPushBody {
  sales: SyncPushItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePushBody(value: unknown): SyncPushBody | null {
  if (!isRecord(value) || !Array.isArray(value.sales) || value.sales.length < 1) {
    return null;
  }
  const sales: SyncPushItem[] = [];
  for (const item of value.sales) {
    if (!isRecord(item) || typeof item.employeeSessionToken !== "string" || !item.sale) {
      return null;
    }
    sales.push({
      sale: item.sale,
      employeeSessionToken: item.employeeSessionToken,
    });
  }
  return sales.length <= MAX_BATCH_SIZE ? { sales } : null;
}

async function responseDetails(response: Response): Promise<{
  status: number;
  body: unknown;
}> {
  return { status: response.status, body: await response.json() };
}

/**
 * POST /api/sync
 *
 * Pushes complete sale atomic units. Each item is committed independently by the
 * existing sale service; a failed item never partially commits. Clients may split a
 * rejected batch and retry the halves without changing any client sale id.
 */
export async function POST(request: Request): Promise<Response> {
  const deviceToken = extractBearerToken(request);
  if (!looksLikeDeviceToken(deviceToken)) {
    return jsonError("Device authentication required.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const parsed = parsePushBody(body);
  if (!parsed) {
    return jsonError(`sales must contain between 1 and ${MAX_BATCH_SIZE} items.`, 400);
  }

  const results: Array<Record<string, unknown>> = [];
  for (let index = 0; index < parsed.sales.length; index += 1) {
    const item = parsed.sales[index];
    const validation = validateSale(item.sale);
    if (!validation.ok || !validation.value) {
      results.push({
        index,
        status: "rejected",
        code: "VALIDATION_ERROR",
        error: "Please correct the highlighted fields.",
        fields: validation.errors ?? {},
      });
      continue;
    }

    try {
      const result = await createSaleFromDevice(
        hashDeviceToken(deviceToken),
        hashEmployeeSessionToken(item.employeeSessionToken),
        validation.value,
      );
      results.push({
        index,
        clientSaleId: validation.value.clientSaleId,
        status: "accepted",
        idempotentReplay: result.idempotentReplay,
        sale: result.sale,
      });
    } catch (error) {
      const mapped = saleErrorResponse(error);
      const details = await responseDetails(mapped);
      results.push({
        index,
        clientSaleId: validation.value.clientSaleId,
        status: "rejected",
        httpStatus: details.status,
        ...(isRecord(details.body) ? details.body : { error: "Sale rejected." }),
      });
    }
  }

  const rejected = results.some((result) => result.status === "rejected");
  return jsonOk(
    {
      schemaVersion: 1,
      results,
      accepted: results.filter((result) => result.status === "accepted").length,
      rejected: results.filter((result) => result.status === "rejected").length,
    },
    rejected ? 207 : 200,
  );
}
