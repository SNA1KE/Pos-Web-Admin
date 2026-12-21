import { eq, and, desc } from "drizzle-orm";

import type { Db } from "@/db/client";
import { commissionRules, commissionRecords, tipRecords } from "@/db/schema/commissions";


import { recordAuditEvent } from "@/audit/service";

export class CommissionRuleNotFoundError extends Error {
  constructor(msg = "Commission rule not found.") { super(msg); this.name = "CommissionRuleNotFoundError"; }
}
export class CommissionForbiddenError extends Error {
  constructor(msg = "Commission access denied.") { super(msg); this.name = "CommissionForbiddenError"; }
}

export async function createCommissionRule(
  db: Db,
  tenantId: string,
  data: {
    name: string;
    ruleType: "percentage" | "fixed";
    rate: number;
    currencyCode: string;
    storeId?: string | null;
    employeeUserId?: string | null;
    effectiveFrom?: Date;
    effectiveTo?: Date | null;
  },
  createdBy: string
): Promise<unknown> {
  const result = await db.insert(commissionRules).values({
    tenantId,
    storeId: data.storeId || null,
    employeeUserId: data.employeeUserId || null,
    name: data.name,
    ruleType: data.ruleType,
    rate: data.rate.toString(),
    currencyCode: data.currencyCode,
    effectiveFrom: data.effectiveFrom || new Date(),
    effectiveTo: data.effectiveTo || null,
    createdBy,
  }).returning();
  const rule = Array.isArray(result) ? result[0] : result;

  // Audit
  try {
    await recordAuditEvent(db, {
      tenantId,
      actorType: "web",
      actorUserId: createdBy,
      action: "commission_rule_create",
      entityType: "commission_rule",
      entityId: rule.id,
      metadata: { name: data.name, ruleType: data.ruleType, rate: data.rate },
    });
  } catch {
    // Don't block on audit failure
  }

  return rule;
}

export async function listCommissionRules(db: Db, tenantId: string): Promise<unknown[]> {
  return db.select().from(commissionRules).where(eq(commissionRules.tenantId, tenantId));
}

export async function listCommissionRecords(
  db: Db,
  tenantId: string,
  filters?: { employeeUserId?: string; storeId?: string; saleId?: string }
): Promise<unknown[]> {
  // Every filter narrows the result; a chained .where() would replace the previous one.
  return db
    .select()
    .from(commissionRecords)
    .where(
      and(
        eq(commissionRecords.tenantId, tenantId),
        filters?.employeeUserId ? eq(commissionRecords.employeeUserId, filters.employeeUserId) : undefined,
        filters?.storeId ? eq(commissionRecords.storeId, filters.storeId) : undefined,
        filters?.saleId ? eq(commissionRecords.saleId, filters.saleId) : undefined,
      ),
    )
    .orderBy(desc(commissionRecords.createdAt));
}

export async function listTipRecords(
  db: Db,
  tenantId: string,
  filters?: { employeeUserId?: string; storeId?: string; saleId?: string }
): Promise<unknown[]> {
  // Every filter narrows the result; a chained .where() would replace the previous one.
  return db
    .select()
    .from(tipRecords)
    .where(
      and(
        eq(tipRecords.tenantId, tenantId),
        filters?.employeeUserId ? eq(tipRecords.employeeUserId, filters.employeeUserId) : undefined,
        filters?.storeId ? eq(tipRecords.storeId, filters.storeId) : undefined,
        filters?.saleId ? eq(tipRecords.saleId, filters.saleId) : undefined,
      ),
    )
    .orderBy(desc(tipRecords.createdAt));
}

export async function accrueCommission(
  db: Db,
  saleId: string,
  tenantId: string,
  storeId: string,
  employeeUserId: string,
  baseAmount: number,
  currencyCode: string
): Promise<unknown> {
  // Idempotency: check if commissions already accrued for this sale
  const existing = await db.select().from(commissionRecords).where(
    eq(commissionRecords.saleId, saleId)
  );
  if (existing.length > 0) {
    return existing; // Already accrued, skip
  }

  // Find applicable rules
  const rules = await db.select().from(commissionRules).where(
    and(
      eq(commissionRules.tenantId, tenantId),
      eq(commissionRules.active, true)
    )
  );

  const records = [];
  for (const rule of rules) {
    // Check store scope
    if (rule.storeId && rule.storeId !== storeId) continue;
    // Check employee scope
    if (rule.employeeUserId && rule.employeeUserId !== employeeUserId) continue;

    const rate = parseFloat(rule.rate);
    let commissionAmount: number;
    if (rule.ruleType === "percentage") {
      commissionAmount = baseAmount * rate;
    } else {
      commissionAmount = rate;
    }

    const result = await db.insert(commissionRecords).values({
      tenantId,
      storeId,
      employeeUserId,
      saleId,
      ruleId: rule.id,
      ruleVersion: rule.updatedAt?.toISOString() || new Date().toISOString(),
      baseAmount: baseAmount.toString(),
      rate: rate.toString(),
      commissionAmount: commissionAmount.toFixed(6),
      currencyCode,
      status: "accrued",
    }).returning();

    records.push(Array.isArray(result) ? result[0] : result);
  }

  return records;
}

export async function recordTip(
  db: Db,
  tenantId: string,
  storeId: string,
  employeeUserId: string,
  saleId: string,
  tenderId: string,
  tipAmount: number,
  currencyCode: string
): Promise<unknown> {
  // Idempotency: check if tip already recorded for this tender
  const existing = await db.select().from(tipRecords).where(
    eq(tipRecords.tenderId, tenderId)
  );
  if (existing.length > 0) {
    return existing[0]; // Already recorded, skip
  }

  const result = await db.insert(tipRecords).values({
    tenantId,
    storeId,
    employeeUserId,
    saleId,
    tenderId,
    tipAmount: tipAmount.toString(),
    currencyCode,
    status: "recorded",
  }).returning();
  return Array.isArray(result) ? result[0] : result;
}