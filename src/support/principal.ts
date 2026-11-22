import { cookies } from "next/headers";
import { verifyAccessToken } from "@/auth/tokens";
import { resolveSupportSession } from "@/support/auth";

export const SUPPORT_ACCESS_TOKEN_COOKIE = "pos_support_access_token";
export const SUPPORT_SESSION_COOKIE = "pos_support_session";

export interface SupportPrincipal {
  readonly supportSessionId: string;
  readonly supportUserId: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: Date;
}

export async function getCurrentSupportPrincipal(): Promise<SupportPrincipal | null> {
  const store = await cookies();
  const token = store.get(SUPPORT_ACCESS_TOKEN_COOKIE)?.value;
  const sessionCookie = store.get(SUPPORT_SESSION_COOKIE)?.value;

  if (!token || !sessionCookie) return null;

  const claims = await verifyAccessToken(token);
  if (!claims) return null;

  const principal = await resolveSupportSession(sessionCookie);
  if (!principal) return null;

  // Verify the token's session ID matches the cookie
  if (claims.sessionId !== sessionCookie) return null;

  return principal;
}

export async function requireSupportPrincipal(): Promise<SupportPrincipal> {
  const principal = await getCurrentSupportPrincipal();
  if (!principal) {
    throw new Error("Support authentication required");
  }
  return principal;
}