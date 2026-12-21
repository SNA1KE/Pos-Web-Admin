import { jsonError, jsonOk } from "@/auth/http";
import { deviceAccountStatus } from "@/db/auth-store";
import { extractBearerToken, hashDeviceToken, looksLikeDeviceToken } from "@/devices/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sync/device-status
 *
 * Asked by a till after a 401, so it can tell "your company is paused" (keep sales,
 * wait) apart from "this till was removed" (re-enroll). Only a live device token
 * learns its own company's status; anything else gets the usual 401.
 */
export async function GET(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!looksLikeDeviceToken(token)) {
    return jsonError("Device authentication required.", 401);
  }
  const status = await deviceAccountStatus(hashDeviceToken(token));
  if (!status) {
    return jsonError("Device authentication required.", 401);
  }
  return jsonOk({ status });
}
