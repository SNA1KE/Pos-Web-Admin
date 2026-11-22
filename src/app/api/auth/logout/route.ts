import { cookies } from "next/headers";

import { clearAuthCookies } from "@/auth/cookies";
import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { getCurrentPrincipal, REFRESH_TOKEN_COOKIE } from "@/auth/principal";
import { logout, logoutByRefreshToken } from "@/auth/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout
 *
 * Revokes server-side state before clearing cookies: a logout that only deleted the
 * cookie would leave a usable session behind. Idempotent and always reports success,
 * so repeated sign-outs and stale tokens behave predictably.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  try {
    const principal = await getCurrentPrincipal();
    if (principal) {
      await logout(principal.sessionId);
    } else {
      const refreshToken = (await cookies()).get(REFRESH_TOKEN_COOKIE)?.value;
      if (refreshToken) {
        await logoutByRefreshToken(refreshToken);
      }
    }
  } catch (error) {
    // Cookies are still cleared: the client's intent is to end the session, and a
    // database hiccup must not leave a token in the browser.
    console.error("[auth] logout could not revoke session:", error);
  }

  return clearAuthCookies(jsonOk({ ok: true }));
}
