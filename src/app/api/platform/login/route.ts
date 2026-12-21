import { GENERIC_AUTH_FAILURE, isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { getClientIp } from "@/api/helpers";
import { checkRateLimitAsync } from "@/api/rate-limiter";
import { PLATFORM_SESSION_COOKIE, PLATFORM_SESSION_SECONDS, platformSignIn } from "@/platform/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/platform/login: master login for the platform owner's team. */
export async function POST(request: Request): Promise<Response> {
  const rl = await checkRateLimitAsync(`platform-login:${getClientIp(request)}`, 5, 60_000);
  if (!rl.allowed) {
    return jsonError("Too many requests. Please try again later.", 429);
  }
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  const body = (await request.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
  if (typeof body.email !== "string" || typeof body.password !== "string" || !body.password) {
    return jsonError(GENERIC_AUTH_FAILURE, 401);
  }

  try {
    const sessionId = await platformSignIn(body.email, body.password);
    if (!sessionId) {
      return jsonError(GENERIC_AUTH_FAILURE, 401);
    }
    const response = jsonOk({ ok: true });
    response.cookies.set({
      name: PLATFORM_SESSION_COOKIE,
      value: sessionId,
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: PLATFORM_SESSION_SECONDS,
    });
    return response;
  } catch (error) {
    console.error("[platform] login failed:", error);
    return jsonError("Sign in is unavailable right now. Please try again shortly.", 503);
  }
}
