import { jsonError, jsonOk } from "@/auth/http";
import { DeviceInvalidError } from "@/db/client";
import {
  hashDeviceToken,
  looksLikeDeviceToken,
  extractBearerToken,
} from "@/devices/tokens";
import {
  DEFAULT_EVENTS_PAGE_SIZE,
  getSyncEvents,
  MAX_EVENTS_PAGE_SIZE,
} from "@/sync/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sync/events?cursor=<decimal>&limit=<1..500>
 *
 * Device-authenticated unified event pull (E2E-23B). Returns ALL outbox events
 * for the tenant (product, inventory, sale, ...) ordered by the per-tenant sync
 * position. Reuses the same cursor and pagination contract as /api/sync/catalog.
 */
export async function GET(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!looksLikeDeviceToken(token)) {
    return jsonError("Device authentication required.", 401);
  }

  const url = new URL(request.url);

  const cursorRaw = url.searchParams.get("cursor") ?? "0";
  if (!/^\d+$/.test(cursorRaw)) {
    return jsonError("cursor must be a non-negative integer.", 400);
  }
  const cursor = Number(cursorRaw);
  if (!Number.isSafeInteger(cursor)) {
    return jsonError("cursor is out of range.", 400);
  }

  const limitRaw = url.searchParams.get("limit");
  let limit = DEFAULT_EVENTS_PAGE_SIZE;
  if (limitRaw !== null) {
    if (!/^\d+$/.test(limitRaw)) {
      return jsonError("limit must be an integer.", 400);
    }
    limit = Number(limitRaw);
    if (limit < 1 || limit > MAX_EVENTS_PAGE_SIZE) {
      return jsonError(`limit must be between 1 and ${MAX_EVENTS_PAGE_SIZE}.`, 400);
    }
  }

  try {
    const page = await getSyncEvents(hashDeviceToken(token), { cursor, limit });
    return jsonOk({ ...page });
  } catch (error) {
    if (error instanceof DeviceInvalidError) {
      return jsonError("Device authentication required.", 401);
    }
    throw error;
  }
}