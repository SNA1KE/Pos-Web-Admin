import { cookies } from "next/headers";
import { verifyAccessToken } from "@/auth/tokens";
import { resolveSupportSession } from "@/support/auth";

/**
 * Checks if the current request is under a support impersonation context.
 * Returns true if the request has an active support session with impersonation enabled.
 */
export async function isSupportImpersonating(): Promise<boolean> {
  try {
    const store = await cookies();
    const token = store.get("pos_support_access_token")?.value;
    const sessionCookie = store.get("pos_support_session")?.value;

    if (!token || !sessionCookie) return false;

    const claims = await verifyAccessToken(token);
    if (!claims || claims.sessionId !== sessionCookie) return false;

    const principal = await resolveSupportSession(sessionCookie);
    if (!principal) return false;

    // Check if this is an impersonation session
    return await __checkImpersonation(sessionCookie);
  } catch {
    return false;
  }
}

async function __checkImpersonation(sessionId: string): Promise<boolean> {
  // Import dynamically to avoid circular deps
  const { __withPooledClient, createDrizzle } = await import("@/db/client");
  const { supportSessions } = await import("@/db/schema/support");
  const { eq } = await import("drizzle-orm");

  return await __withPooledClient(async (client) => {
    const db = createDrizzle(client);
    const sessions = await db
      .select()
      .from(supportSessions)
      .where(eq(supportSessions.id, sessionId))
      .limit(1);

    if (sessions.length === 0) return false;
    return sessions[0].impersonation === true && !sessions[0].revokedAt;
  });
}

/**
 * Guard function to call at the start of any mutation route.
 * Throws SupportReadOnlyError if under impersonation.
 */
export async function assertNotImpersonating(): Promise<void> {
  const impersonating = await isSupportImpersonating();
  if (impersonating) {
    const { SupportReadOnlyError } = await import("./service");
    throw new SupportReadOnlyError();
  }
}