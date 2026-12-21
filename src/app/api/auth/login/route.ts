import { setAuthCookies } from "@/auth/cookies";
import { GENERIC_AUTH_FAILURE, jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import {
  AccountPendingError,
  AccountSuspendedError,
  InvalidCredentialsError,
  login,
} from "@/auth/service";
import { validateLogin } from "@/auth/validation";
import { getClientIp, getCorrelationId } from "@/api/helpers";
import { checkRateLimitAsync } from "@/api/rate-limiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/login
 *
 * Resolves exactly one active membership for the email. Tenant and role come from
 * the database, never from the request.
 */

export async function POST(request: Request): Promise<Response> {
  const correlationId = getCorrelationId(request);
  const ip = getClientIp(request);
  const rl = await checkRateLimitAsync(`login:${ip}`, 5, 60_000);
  if (!rl.allowed) {
    return jsonError("Too many requests. Please try again later.", 429, undefined, correlationId);
  }

  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(GENERIC_AUTH_FAILURE, 401);
  }

  const validation = validateLogin(body);
  if (!validation.ok || !validation.value) {
    // Same status and message shape as a real credential failure.
    return jsonError(GENERIC_AUTH_FAILURE, 401);
  }

  try {
    const tokens = await login(validation.value.email, validation.value.password);
    return setAuthCookies(jsonOk({ ok: true }), tokens);
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      return jsonError(GENERIC_AUTH_FAILURE, 401);
    }

    if (error instanceof AccountPendingError) {
      return jsonError("Your account is waiting for approval. We will let you know when it is ready.", 403);
    }
    if (error instanceof AccountSuspendedError) {
      return jsonError("This account is not active. Please contact support.", 403);
    }

    // An outage must not look like a wrong password.
    console.error("[auth] login failed:", error);
    return jsonError("Sign in is unavailable right now. Please try again shortly.", 503);
  }
}
