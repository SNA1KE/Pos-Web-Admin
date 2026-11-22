import { setAuthCookies } from "@/auth/cookies";
import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { EmailTakenError, register } from "@/auth/service";
import { validateRegistration } from "@/auth/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/auth/register
 *
 * Creates the merchant (tenant), its first store, the owner user, the owner
 * membership and a session in one atomic database call. The client never supplies a
 * tenant id, a role, or a user id: they are created server-side.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }

  const validation = validateRegistration(body);
  if (!validation.ok || !validation.value) {
    return jsonError("Please correct the highlighted fields.", 400, validation.errors);
  }

  try {
    const tokens = await register(validation.value);
    return setAuthCookies(jsonOk({ ok: true }, 201), tokens);
  } catch (error) {
    if (error instanceof EmailTakenError) {
      // Generic conflict: does not confirm whether the address is registered to a
      // merchant the caller can see.
      return jsonError("That email address cannot be used.", 409);
    }

    console.error("[auth] registration failed:", error);
    return jsonError("Registration could not be completed.", 500);
  }
}
