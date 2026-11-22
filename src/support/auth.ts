import { verifyPassword, getDummyHash } from "@/auth/password";
import { signAccessToken } from "@/auth/tokens";
import { __withPooledClient, createDrizzle } from "@/db/client";
import { supportUsers, supportSessions } from "@/db/schema/support";
import { eq } from "drizzle-orm";

export const SUPPORT_ACCESS_TOKEN_COOKIE = "pos_support_access_token";
export const SUPPORT_SESSION_COOKIE = "pos_support_session";

const SUPPORT_SESSION_TTL = 8 * 60 * 60; // 8 hours max

export interface SupportPrincipal {
  readonly supportSessionId: string;
  readonly supportUserId: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: Date;
}

export async function authenticateSupport(
  email: string,
  password: string
): Promise<{ supportUserId: string; email: string; role: string } | null> {
  return await __withPooledClient(async (client) => {
    const db = createDrizzle(client);
    const result = await db
      .select()
      .from(supportUsers)
      .where(eq(supportUsers.email, email.toLowerCase().trim()))
      .limit(1);

    if (result.length === 0) {
      await verifyPassword(await getDummyHash(), password);
      return null;
    }

    const user = result[0];
    if (!user.active || user.deletedAt) {
      await verifyPassword(await getDummyHash(), password);
      return null;
    }

    const valid = await verifyPassword(user.passwordHash, password);
    if (!valid) return null;

    return {
      supportUserId: user.id,
      email: user.email,
      role: user.role,
    };
  });
}

export async function createSupportSessionToken(
  supportUserId: string
): Promise<{ accessToken: string; sessionId: string; expiresAt: Date }> {
  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SUPPORT_SESSION_TTL * 1000);

  await __withPooledClient(async (client) => {
    const db = createDrizzle(client);
    await db.insert(supportSessions).values({
      id: sessionId,
      supportUserId,
      reason: "support_login",
      expiresAt,
      impersonation: false,
    });
  });

  const accessToken = await signAccessToken(sessionId);
  return { accessToken, sessionId, expiresAt };
}

export async function resolveSupportSession(
  sessionId: string
): Promise<SupportPrincipal | null> {
  return await __withPooledClient(async (client) => {
    const db = createDrizzle(client);
    const sessions = await db
      .select()
      .from(supportSessions)
      .where(eq(supportSessions.id, sessionId))
      .limit(1);

    if (sessions.length === 0) return null;
    const session = sessions[0];

    if (session.revokedAt) return null;
    if (new Date(session.expiresAt) < new Date()) return null;

    const users = await db
      .select()
      .from(supportUsers)
      .where(eq(supportUsers.id, session.supportUserId))
      .limit(1);

    if (users.length === 0 || !users[0].active) return null;

    return {
      supportSessionId: session.id,
      supportUserId: session.supportUserId,
      email: users[0].email,
      role: users[0].role,
      expiresAt: new Date(session.expiresAt),
    };
  });
}

export async function revokeSupportSessionById(sessionId: string): Promise<void> {
  await __withPooledClient(async (client) => {
    const db = createDrizzle(client);
    await db
      .update(supportSessions)
      .set({ revokedAt: new Date() })
      .where(eq(supportSessions.id, sessionId));
  });
}
