import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { getClientIp } from "@/api/helpers";
import { checkRateLimitAsync } from "@/api/rate-limiter";
import { hashPassword } from "@/auth/password";
import {
  authenticateSupport,
  createSupportSessionToken,
} from "@/support/auth";
import { SUPPORT_ACCESS_TOKEN_COOKIE } from "@/support/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const ip = getClientIp(request);
  const rl = await checkRateLimitAsync(`support-login:${ip}`, 5, 60_000);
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
    return jsonError("Invalid request.", 401);
  }

  const { email, password } = (body as any) || {};
  if (!email || !password) {
    return jsonError("Invalid credentials.", 401);
  }

  const user = await authenticateSupport(email, password);
  if (!user) {
    return jsonError("Invalid credentials.", 401);
  }

  const { accessToken, sessionId, expiresAt } = await createSupportSessionToken(user.supportUserId);

  const response = jsonOk({ success: true, expiresAt: expiresAt.toISOString() });
  const isSecure = process.env.NODE_ENV === "production";

  response.cookies.set({
    name: SUPPORT_ACCESS_TOKEN_COOKIE,
    value: accessToken,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 15 * 60,
  });

  response.cookies.set({
    name: "pos_support_session",
    value: sessionId,
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure,
    path: "/",
    maxAge: 8 * 60 * 60,
  });

  return response;
}