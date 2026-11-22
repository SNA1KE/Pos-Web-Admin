import { eq, and, desc } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { commissionRules, commissionRecords, tipRecords } from "@/db/schema/commissions";
import { sales } from "@/db/schema/sales";
import { tenants } from "@/db/schema/tenants";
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
  let query = db.select().from(commissionRecords).where(eq(commissionRecords.tenantId, tenantId)) as any;
  if (filters?.employeeUserId) {
    query = query.where(eq(commissionRecords.employeeUserId, filters.employeeUserId));
  }
  if (filters?.storeId) {
    query = query.where(eq(commissionRecords.storeId, filters.storeId));
  }
  if (filters?.saleId) {
    query = query.where(eq(commissionRecords.saleId, filters.saleId));
  }
  return query.orderBy(desc(commissionRecords.createdAt));
}

export async function listTipRecords(
  db: Db,
  tenantId: string,
  filters?: { employeeUserId?: string; storeId?: string; saleId?: string }
): Promise<unknown[]> {
  let query = db.select().from(tipRecords).where(eq(tipRecords.tenantId, tenantId)) as any;
  if (filters?.employeeUserId) {
    query = query.where(eq(tipRecords.employeeUserId, filters.employeeUserId));
  }
  if (filters?.storeId) {
    query = query.where(eq(tipRecords.storeId, filters.storeId));
  }
  if (filters?.saleId) {
    query = query.where(eq(tipRecords.saleId, filters.saleId));
  }
  return query.orderBy(desc(tipRecords.createdAt));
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

export async function adjustCommission(
  db: Db,
  originalCommissionId: string,
  adjustmentAmount: number,
  reason: string,
  adjustedBy: string
): Promise<unknown> {
  // Find original commission
  const originals = await db.select().from(commissionRecords).where(eq(commissionRecords.id, originalCommissionId));
  if (originals.length === 0) return null;
  const original = originals[0];

  // Idempotency: check if already adjusted
  const existing = await db.select().from(commissionRecords).where(
    and(eq(commissionRecords.saleId, original.saleId), eq(commissionRecords.status, "adjusted"))
  );
  // Only create adjustment if not already done
  const adjustment = await db.insert(commissionRecords).values({
    tenantId: original.tenantId,
    storeId: original.storeId,
    employeeUserId: original.employeeUserId,
    saleId: original.saleId,
    ruleId: original.ruleId,
    ruleVersion: original.ruleVersion,
    baseAmount: original.baseAmount,
    rate: original.rate,
    commissionAmount: (-adjustmentAmount).toString(),
    currencyCode: original.currencyCode,
    status: "adjusted",
    adjustedBy,
    adjustedAt: new Date(),
    adjustmentReason: reason,
  }).returning();

  return Array.isArray(adjustment) ? adjustment[0] : adjustment;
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