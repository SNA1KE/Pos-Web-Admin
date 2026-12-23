import { NextResponse } from "next/server";

/**
 * Shared HTTP helpers for the auth endpoints.
 *
 * Two rules drive these:
 *  - Auth responses are never cached (`no-store`), because they carry Set-Cookie and
 *    identity data.
 *  - Failure messages are generic. They must not distinguish "no such account" from
 *    "wrong password", or reveal whether a session was revoked versus unknown.
 */

export function noStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  response.headers.set("Pragma", "no-cache");
  return response;
}

export function jsonError(
  message: string,
  status: number,
  fields?: Record<string, string>,
  correlationId?: string,
): NextResponse {
  const response = NextResponse.json(fields ? { error: message, fields } : { error: message }, { status });
  if (correlationId) response.headers.set("X-Correlation-Id", correlationId);
  return noStore(response);
}

export function jsonOk(body: Record<string, unknown>, status = 200): NextResponse {
  return noStore(NextResponse.json(body, { status }));
}

/**
 * Rejects a state-changing request whose `Origin` is present and does not match this
 * server. Cookie-based auth needs this in addition to SameSite, because SameSite is a
 * browser policy rather than a server-side check. Requests without an `Origin` header
 * (server-to-server, curl, tests) are allowed and still require a valid token.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }

  try {
    // Behind a reverse proxy (CloudPanel nginx, Cloudflare) request.url carries the
    // internal address, so compare against the host the browser actually addressed.
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    const sender = new URL(origin);
    return host ? sender.host === host : sender.origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export const GENERIC_AUTH_FAILURE = "Invalid email or password.";
