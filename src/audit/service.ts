import { auditEvents } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * Append-only audit writer. It is deliberately explicit: sensitive actions call this
 * inside the same transaction as the action itself, so there is no trigger magic and
 * no audit row for a rolled-back change. PINs, tokens and password hashes are never
 * accepted by this helper.
 */
export interface AuditInput {
  tenantId: string;
  storeId?: string | null;
  actorUserId?: string | null;
  actorType: "web" | "employee" | "device" | "system";
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEvent(db: Db, input: AuditInput): Promise<void> {
  await db.insert(auditEvents).values({
    tenantId: input.tenantId,
    storeId: input.storeId ?? null,
    actorUserId: input.actorUserId ?? null,
    actorType: input.actorType,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    metadata: input.metadata ?? {},
  });
}
