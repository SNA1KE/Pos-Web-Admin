import { eq, sql } from "drizzle-orm";

import type { Db } from "@/db/client";
import { tenants, stores } from "@/db/schema";
import { supportUsers, supportSessions } from "@/db/schema/support";
import { recordAuditEvent } from "@/audit/service";

export class SupportAuthError extends Error {
  constructor(message = "Support authentication required.") {
    super(message);
    this.name = "SupportAuthError";
  }
}

export class SupportForbiddenError extends Error {
  constructor(message = "Support access denied.") {
    super(message);
    this.name = "SupportForbiddenError";
  }
}

export class SupportSessionExpiredError extends Error {
  constructor(message = "Support session expired or revoked.") {
    super(message);
    this.name = "SupportSessionExpiredError";
  }
}

export class SupportTenantNotFoundError extends Error {
  constructor(message = "Tenant not found.") {
    super(message);
    this.name = "SupportTenantNotFoundError";
  }
}

export class SupportReadOnlyError extends Error {
  constructor(message = "Write operations are not allowed during support impersonation.") {
    super(message);
    this.name = "SupportReadOnlyError";
  }
}

const MAX_IMPERSONATION_MINUTES = 30;

export async function authenticateSupportUser(
  db: Db,
  email: string,
  passwordHash: string
): Promise<{ id: string; email: string; displayName: string | null; role: string } | null> {
  const result = await db
    .select()
    .from(supportUsers)
    .where(eq(supportUsers.email, email.toLowerCase().trim()))
    .limit(1);

  if (result.length === 0) return null;
  const user = result[0];
  if (!user.active || user.deletedAt) return null;
  if (user.passwordHash !== passwordHash) return null;

  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
  };
}

export async function createSupportSession(
  db: Db,
  supportUserId: string,
  targetTenantId: string | null,
  reason: string,
  caseReference: string | null,
  impersonation: boolean,
  expiryMinutes: number
): Promise<string> {
  const boundedMinutes = Math.min(expiryMinutes, MAX_IMPERSONATION_MINUTES);
  const expiresAt = new Date(Date.now() + boundedMinutes * 60 * 1000);

  const [result] = await db
    .insert(supportSessions)
    .values({
      supportUserId,
      targetTenantId,
      reason,
      caseReference,
      expiresAt,
      impersonation,
    })
    .returning();

  await recordAuditEvent(db, {
    tenantId: targetTenantId || "00000000-0000-0000-0000-000000000000",
    actorType: "system",
    actorUserId: supportUserId,
    action: "support_session_create",
    entityType: "support_session",
    entityId: result.id,
    metadata: { impersonation, expiryMinutes: boundedMinutes, reason },
  });

  return result.id;
}

export async function validateSupportSession(
  db: Db,
  sessionId: string
): Promise<{ session: typeof supportSessions.$inferSelect; supportUser: typeof supportUsers.$inferSelect } | null> {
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

  return { session, supportUser: users[0] };
}

export async function revokeSupportSession(
  db: Db,
  sessionId: string,
  revokedBy: string
): Promise<void> {
  await db
    .update(supportSessions)
    .set({ revokedAt: new Date(), revokedBy })
    .where(eq(supportSessions.id, sessionId));

  const sessions = await db
    .select()
    .from(supportSessions)
    .where(eq(supportSessions.id, sessionId))
    .limit(1);

  if (sessions.length > 0) {
    await recordAuditEvent(db, {
      tenantId: sessions[0].targetTenantId || "00000000-0000-0000-0000-000000000000",
      actorType: "system",
      actorUserId: revokedBy,
      action: "support_session_revoke",
      entityType: "support_session",
      entityId: sessionId,
      metadata: { revokedBy },
    });
  }
}

export async function lookupTenants(
  db: Db,
  query: string,
  limit: number = 20,
  offset: number = 0
): Promise<{ tenants: unknown[]; total: number }> {
  const result = await db
    .select({
      id: tenants.id,
      name: tenants.name,
      createdAt: tenants.createdAt,
    })
    .from(tenants)
    .where(sql`LOWER(${tenants.name}) LIKE ${"%" + query.toLowerCase() + "%"}`)
    .limit(limit)
    .offset(offset);

  return { tenants: result, total: result.length };
}

export async function getTenantDiagnostics(
  db: Db,
  tenantId: string
): Promise<Record<string, unknown>> {
  const tenant = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);

  if (tenant.length === 0) {
    throw new SupportTenantNotFoundError();
  }

  const storeList = await db
    .select()
    .from(stores)
    .where(eq(stores.tenantId, tenantId));

  return {
    tenant: {
      id: tenant[0].id,
      name: tenant[0].name,
      createdAt: tenant[0].createdAt,
    },
    stores: storeList.map((s: Record<string, unknown>) => ({
      id: s.id,
      name: s.name,
      active: s.active,
    })),
    storeCount: storeList.length,
  };
}

export function isImpersonationReadOnly(): boolean {
  return true;
}