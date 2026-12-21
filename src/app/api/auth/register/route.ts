import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { EmailTakenError, requestAccount } from "@/auth/service";
import { validateAccountRequest } from "@/auth/validation";
import { getClientIp } from "@/api/helpers";
import { checkRateLimitAsync } from "@/api/rate-limiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/register
 *
 * Sends a company sign-up request. The business, first store and owner account are
 * created 'pending' and cannot sign in until a platform admin approves them (0023).
 * The client never supplies a tenant id, a role, or a user id.
 */
export async function POST(request: Request): Promise<Response> {
  const rl = await checkRateLimitAsync(`register:${getClientIp(request)}`, 5, 60_000);
  if (!rl.allowed) {
    return jsonError("Too many requests. Please try again later.", 429);
  }

  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateAccountRequest(body);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    await requestAccount(validation.value);
    return jsonOk({ ok: true, pending: true }, 201);
  } catch (error) {
    if (error instanceof EmailTakenError) {
      // Generic conflict: does not confirm whether the address is registered to a
      // merchant the caller can see.
      return jsonError("That email address cannot be used.", 409);
    }

    console.error("[auth] account request failed:", error);
    return jsonError("Your request could not be sent. Please try again.", 500);
  }
}
