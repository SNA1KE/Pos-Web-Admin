import { cookies } from "next/headers";

import { getDummyHash, verifyPassword } from "@/auth/password";
import { normalizeEmail } from "@/auth/validation";
import { platformCreateSession, platformLoginRecord, platformResolveSession } from "@/db/auth-store";

/**
 * Platform (master) login. A separate cookie and session table from merchant logins:
 * a merchant session can never act here, and this session never carries a tenant.
 */
export const PLATFORM_SESSION_COOKIE = "pos_platform_session";
export const PLATFORM_SESSION_SECONDS = 8 * 60 * 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function platformSignIn(email: string, password: string): Promise<string | null> {
  const normalized = normalizeEmail(email);
  const record = normalized ? await platformLoginRecord(normalized) : null;
  if (!record) {
    await verifyPassword(await getDummyHash(), password);
    return null;
  }
  if (!(await verifyPassword(record.passwordHash, password))) {
    return null;
  }
  return platformCreateSession(
    record.platformUserId,
    new Date(Date.now() + PLATFORM_SESSION_SECONDS * 1000),
  );
}

/** The session id from the cookie, or null when absent or no longer valid. */
export async function currentPlatformSession(): Promise<{ sessionId: string; email: string } | null> {
  const sessionId = (await cookies()).get(PLATFORM_SESSION_COOKIE)?.value;
  if (!sessionId || !UUID.test(sessionId)) {
    return null;
  }
  const principal = await platformResolveSession(sessionId);
  return principal ? { sessionId, email: principal.email } : null;
}
