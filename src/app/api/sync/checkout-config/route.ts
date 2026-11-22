import { jsonOk } from "@/auth/http";
import { hashDeviceToken, looksLikeDeviceToken, extractBearerToken } from "@/devices/tokens";
import { saleErrorResponse, jsonSaleError } from "@/sales/http";
import { getDeviceCheckoutConfig } from "@/sales/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sync/checkout-config
 *
 * Device-authenticated checkout configuration. The store comes from the credential;
 * the response carries the explicit currency/tax settings and active employees. When
 * settings are absent, `settings` is null and the terminal must not allow checkout.
 */
export async function GET(request: Request): Promise<Response> {
  const token = extractBearerToken(request);
  if (!looksLikeDeviceToken(token)) {
    return jsonSaleError("Device authentication required.", 401);
  }

  try {
    const config = await getDeviceCheckoutConfig(hashDeviceToken(token));
    return jsonOk({ config });
  } catch (error) {
    return saleErrorResponse(error);
  }
}
