import { jsonError, jsonOk } from "@/auth/http";
import { DeviceInvalidError } from "@/db/client";
import {
  hashDeviceToken,
  looksLikeDeviceToken,
  extractBearerToken,
} from "@/devices/tokens";
import {
  getInventorySnapshot,
  INVENTORY_SNAPSHOT_SCHEMA_VERSION,
} from "@/sync/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!looksLikeDeviceToken(token)) {
    return jsonError("Device authentication required.", 401);
  }

  try {
    const snapshot = await getInventorySnapshot(hashDeviceToken(token));
    return jsonOk({ ...snapshot });
  } catch (error) {
    if (error instanceof DeviceInvalidError) {
      return jsonError("Device authentication required.", 401);
    }
    throw error;
  }
}