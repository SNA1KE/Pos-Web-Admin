import { cookies } from "next/headers";

import { clearAuthCookies, setAuthCookies } from "@/auth/cookies";
import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { REFRESH_TOKEN_COOKIE } from "@/auth/principal";
import { refresh } from "@/auth/service";
import { validateRefresh } from "@/auth/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/refresh
 *
 * Accepts the refresh token from the body or the httpOnly cookie and rotates it.
 *
 * Outcomes:
 *  - rotation or a bounded grace re-issue -> new access + refresh pair
 *  - reuse outside policy -> the session is revoked server-side; cookies are cleared
 *  - anything else -> generic 401 with cookies cleared
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    // An empty body is fine when the token arrives via cookie.
  }

  const store = await cookies();
  const fromCookie = store.get(REFRESH_TOKEN_COOKIE)?.value;
  const validation = validateRefresh(body);

  const token = validation.value?.refreshToken ?? fromCookie;
  if (!token) {
    return clearAuthCookies(jsonError("Session expired. Please sign in again.", 401));
  }

  const outcome = await refresh(token);
  if (!outcome.ok) {
    return clearAuthCookies(jsonError("Session expired. Please sign in again.", 401));
  }

  return setAuthCookies(jsonOk({ ok: true }), outcome.tokens);
}
