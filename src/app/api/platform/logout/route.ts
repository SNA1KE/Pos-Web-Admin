import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { platformRevokeSession } from "@/db/auth-store";
import { currentPlatformSession, PLATFORM_SESSION_COOKIE } from "@/platform/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/platform/logout: revokes the platform session, then clears the cookie. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  const session = await currentPlatformSession();
  if (session) {
    await platformRevokeSession(session.sessionId);
  }
  const response = jsonOk({ ok: true });
  response.cookies.set({ name: PLATFORM_SESSION_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
}
