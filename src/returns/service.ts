import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import { withSession, type Db, type SessionContext } from "@/db/client";
import { appendOutboxEvent } from "@/db/outbox";
import { inventoryBalances, inventoryMovements, shifts } from "@/db/schema";
import { commissionRecords } from "@/db/schema/commissions";
import { refunds, salesReturnLines, salesReturns } from "@/db/schema/returns";
import {
  addDecimals,
  isZeroDecimal,
  normalizeDecimal as normalizeQuantity,
} from "@/inventory/validation";
import { addMoney, compareMoney, prorateMoney, subtractMoney, sumMoney } from "@/sales/money";
import { loadSale, type SaleDto } from "@/sales/service";
import { totalsFor } from "@/shifts/service";

/**
 * RET-02 returns, refunds and voids.
 *
 * Sales are append-only, so every correction is a reversal:
 *  - a return is requested, then approved (stock + refund) or rejected by a manager;
 *  - a void is a return of every line, approved immediately, and is allowed only while
 *    the drawer that took the sale is still open. After close, use a return.
 *
 * Return, stock movements, refund rows, commission reversal and audit commit together.
 * Corrections to one sale are serialized, so concurrent returns cannot exceed what
 * was sold. A cash refund is charged to an open drawer when one is named.
 */

export type ReturnDisposition = "restock" | "damaged" | "unsellable";
export type RefundMethod = "cash" | "check" | "external_terminal";

const DISPOSITIONS = new Set<unknown>(["restock", "damaged", "unsellable"]);
const REFUND_METHODS = new Set<unknown>(["cash", "check", "external_terminal"]);
const MANAGER_ROLES = new Set(["owner", "manager"]);

export class ReturnError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
    readonly code: string,
  ) {
    super(message);
    this.name = "ReturnError";
  }
}

const invalid = (message: string) => new ReturnError(message, 400, "RETURN_INVALID");
const conflict = (message: string) => new ReturnError(message, 409, "RETURN_CONFLICT");
const missing = () => new ReturnError("Return not found.", 404, "RETURN_NOT_FOUND");

export interface ReturnDto {
  id: string;
  kind: "return" | "void";
  saleId: string;
  saleNumber: number;
  storeId: string;
  status: "requested" | "completed" | "rejected";
  reason: string;
  disposition: ReturnDisposition;
  employeeUserId: string;
  managerUserId: string | null;
  requestedAt: string;
  completedAt: string | null;
  rejectedAt: string | null;
  currencyCode: string;
  currencyScale: number;
  total: string;
  lines: Array<{
    id: string;
    saleLineId: string;
    variantId: string;
    sku: string;
    productName: string;
    variantName: string;
    soldQuantity: string;
    returnedQuantity: string;
    taxAmount: string;
    lineTotal: string;
  }>;
  refunds: Array<{ id: string; method: RefundMethod; amount: string; shiftId: string | null }>;
}

export interface CreateReturnInput {
  /** Client-generated; repeating it returns the original request. */
  clientReturnId: string;
  saleId: string;
  lines: Array<{ saleLineId: string; quantity: string }>;
  reason: string;
  disposition: ReturnDisposition;
}

type ReturnRow = typeof salesReturns.$inferSelect;

const plain = (value: string) => normalizeQuantity(value) ?? "0";

export function parseReason(raw: unknown): string {
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (reason.length < 1 || reason.length > 200) {
    throw invalid("Enter a reason of 1 to 200 characters.");
  }
  return reason;
}

export function parseDisposition(raw: unknown): ReturnDisposition {
  if (!DISPOSITIONS.has(raw)) throw invalid("Choose restock, damaged or unsellable.");
  return raw as ReturnDisposition;
}

export function parseRefundMethod(raw: unknown): RefundMethod {
  if (!REFUND_METHODS.has(raw)) throw invalid("Choose a cash, check or external terminal refund.");
  return raw as RefundMethod;
}

function requireManager(context: SessionContext): void {
  if (!MANAGER_ROLES.has(context.role)) {
    throw new ReturnError("Only an owner or manager can do this.", 403, "RETURN_FORBIDDEN");
  }
}

async function requireStore(db: Db, storeId: string): Promise<void> {
  const result = await db.execute(
    sql`SELECT auth.actor_can_use_store(${storeId}::uuid) AS allowed`,
  );
  if ((result.rows as Array<{ allowed: boolean }>)[0]?.allowed !== true) {
    throw new ReturnError("You cannot manage sales for this store.", 403, "RETURN_FORBIDDEN");
  }
}

/** pos_app may not row-lock `sales` (it is append-only), hence an advisory lock. */
async function lockSale(db: Db, tenantId: string, saleId: string): Promise<SaleDto> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:return:${saleId}`}, 0))`,
  );
  return loadSale(db, tenantId, saleId);
}

async function toDtos(db: Db, rows: ReturnRow[]): Promise<ReturnDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const lines = await db
    .select()
    .from(salesReturnLines)
    .where(inArray(salesReturnLines.returnId, ids))
    .orderBy(asc(salesReturnLines.sku));
  const money = await db.select().from(refunds).where(inArray(refunds.returnId, ids));
  return rows.map((row) => {
    const own = lines.filter((line) => line.returnId === row.id);
    return {
      id: row.id,
      kind: row.kind as ReturnDto["kind"],
      saleId: row.saleId,
      saleNumber: row.saleNumber,
      storeId: row.storeId,
      status: row.status as ReturnDto["status"],
      reason: row.reason,
      disposition: (row.disposition ?? "restock") as ReturnDisposition,
      employeeUserId: row.employeeUserId,
      managerUserId: row.managerUserId,
      requestedAt: row.requestedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
      rejectedAt: row.rejectedAt?.toISOString() ?? null,
      currencyCode: row.currencyCode,
      currencyScale: row.currencyScale,
      total: sumMoney(
        own.map((line) => line.lineTotal),
        row.currencyScale,
      ),
      lines: own.map((line) => ({
        id: line.id,
        saleLineId: line.saleLineId,
        variantId: line.variantId,
        sku: line.sku,
        productName: line.productName,
        variantName: line.variantName,
        soldQuantity: plain(line.soldQuantity),
        returnedQuantity: plain(line.returnedQuantity),
        taxAmount: plain(line.taxAmount),
        lineTotal: plain(line.lineTotal),
      })),
      refunds: money
        .filter((refund) => refund.returnId === row.id)
        .map((refund) => ({
          id: refund.id,
          method: refund.refundMethod as RefundMethod,
          amount: plain(refund.amount),
          shiftId: refund.shiftId,
        })),
    };
  });
}

async function findReturn(db: Db, tenantId: string, id: string): Promise<ReturnRow | undefined> {
  const rows = await db
    .select()
    .from(salesReturns)
    .where(and(eq(salesReturns.id, id), eq(salesReturns.tenantId, tenantId)))
    .limit(1);
  return rows[0];
}

async function readReturn(db: Db, tenantId: string, id: string): Promise<ReturnDto> {
  const row = await findReturn(db, tenantId, id);
  if (!row) throw missing();
  return (await toDtos(db, [row]))[0]!;
}

/** Quantity already claimed by requested or completed returns, per sale line. */
async function claimedByLine(
  db: Db,
  tenantId: string,
  saleId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({ line: salesReturnLines })
    .from(salesReturnLines)
    .innerJoin(salesReturns, eq(salesReturns.id, salesReturnLines.returnId))
    .where(
      and(
        eq(salesReturns.tenantId, tenantId),
        eq(salesReturns.saleId, saleId),
        ne(salesReturns.status, "rejected"),
      ),
    );
  const claimed = new Map<string, string>();
  for (const { line } of rows) {
    claimed.set(
      line.saleLineId,
      addDecimals(claimed.get(line.saleLineId) ?? "0", plain(line.returnedQuantity)),
    );
  }
  return claimed;
}

async function insertReturn(
  db: Db,
  context: SessionContext,
  sale: SaleDto,
  input: {
    id: string;
    kind: "return" | "void";
    reason: string;
    disposition: ReturnDisposition;
    lines: Array<{ saleLineId: string; quantity: string }>;
  },
): Promise<void> {
  const claimed = await claimedByLine(db, context.tenantId, sale.id);
  const seen = new Set<string>();
  const scale = sale.currencyScale;

  const values = input.lines.map((requested) => {
    const line = sale.lines.find((candidate) => candidate.id === requested.saleLineId);
    const quantity = normalizeQuantity(requested.quantity);
    if (!line || seen.has(requested.saleLineId)) {
      throw invalid("Each returned line must be a different line of this sale.");
    }
    if (!quantity || isZeroDecimal(quantity)) {
      throw invalid("Returned quantity must be greater than zero.");
    }
    seen.add(requested.saleLineId);

    const before = claimed.get(line.id) ?? "0";
    const after = addDecimals(before, quantity);
    if (compareMoney(after, line.quantity) > 0) {
      throw conflict(`That is more of ${line.sku} than is still returnable.`);
    }
    // Share = value up to `after` minus value up to `before`, so partial returns of a
    // line always add up to exactly what the customer paid for it.
    const share = (amount: string) =>
      subtractMoney(
        prorateMoney(amount, after, line.quantity, scale),
        prorateMoney(amount, before, line.quantity, scale),
        scale,
      );
    return {
      tenantId: context.tenantId,
      returnId: input.id,
      saleLineId: line.id,
      variantId: line.variantId,
      sku: line.sku,
      productName: line.productName,
      variantName: line.variantName,
      description: line.description,
      soldQuantity: line.quantity,
      returnedQuantity: quantity,
      unitPrice: line.unitPrice,
      discount: share(line.discount),
      taxRate: line.taxRate,
      taxAmount: share(line.taxAmount),
      lineTotal: share(line.lineTotal),
    };
  });
  if (values.length === 0) throw invalid("Choose at least one line to return.");

  await db.insert(salesReturns).values({
    id: input.id,
    tenantId: context.tenantId,
    storeId: sale.storeId,
    saleId: sale.id,
    saleNumber: sale.saleNumber,
    employeeUserId: context.userId,
    shiftId: sale.shiftId,
    kind: input.kind,
    status: "requested",
    reason: input.reason,
    disposition: input.disposition,
    currencyCode: sale.currencyCode,
    currencyScale: scale,
  });
  await db.insert(salesReturnLines).values(values);
}

async function restock(db: Db, context: SessionContext, ret: ReturnDto): Promise<void> {
  // Same lock order as a sale (variant id), so the two cannot deadlock.
  const lines = [...ret.lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
  for (const line of lines) {
    const key = and(
      eq(inventoryBalances.tenantId, context.tenantId),
      eq(inventoryBalances.storeId, ret.storeId),
      eq(inventoryBalances.variantId, line.variantId),
    );
    const balance = (
      await db.select().from(inventoryBalances).where(key).for("update").limit(1)
    )[0];
    // Selling requires a balance row and rows are never deleted.
    if (!balance) throw new Error("Inventory balance missing for a sold variant.");
    const before = plain(balance.quantity);
    const after = addDecimals(before, line.returnedQuantity);
    await db.update(inventoryBalances).set({ quantity: after, updatedAt: new Date() }).where(key);
    const movement = (
      await db
        .insert(inventoryMovements)
        .values({
          tenantId: context.tenantId,
          storeId: ret.storeId,
          variantId: line.variantId,
          returnId: ret.id,
          quantityDelta: line.returnedQuantity,
          quantityBefore: before,
          quantityAfter: after,
          reason: ret.kind,
          reference: `${ret.kind.toUpperCase()}-${ret.saleNumber}`,
          note: ret.reason,
          actorUserId: context.userId,
        })
        .returning()
    )[0]!;
    await appendOutboxEvent(db, {
      eventType: "inventory.balance_changed",
      aggregateType: "inventory",
      aggregateId: line.variantId,
      payload: {
        v: 1,
        movementId: movement.id,
        storeId: ret.storeId,
        variantId: line.variantId,
        delta: line.returnedQuantity,
        resultingBalance: after,
        reason: ret.kind,
        sourceType: ret.kind,
        sourceId: ret.id,
        createdAt: new Date().toISOString(),
      },
    });
  }
}

/** Locks the drawer so a close cannot miss the refund, and refuses to overdraw it. */
async function requireDrawer(
  db: Db,
  context: SessionContext,
  storeId: string,
  shiftId: string,
  cashOut: string,
): Promise<void> {
  const shift = (
    await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.id, shiftId),
          eq(shifts.tenantId, context.tenantId),
          eq(shifts.storeId, storeId),
        ),
      )
      .for("update")
      .limit(1)
  )[0];
  if (!shift || shift.status !== "open") {
    throw conflict("That drawer is not open in this store.");
  }
  const totals = await totalsFor(db, context.tenantId, shiftId, shift.currencyScale);
  const inDrawer = addMoney(plain(shift.openingFloat), totals.expectedCash, shift.currencyScale);
  if (compareMoney(cashOut, inDrawer) > 0) {
    throw conflict("The drawer does not hold enough cash for this refund.");
  }
}

async function settle(
  db: Db,
  context: SessionContext,
  ret: ReturnDto,
  sale: SaleDto,
  payouts: Array<{ method: RefundMethod; amount: string; reference: string | null }>,
  shiftId: string | null,
): Promise<void> {
  const now = new Date();
  if (ret.disposition === "restock") await restock(db, context, ret);

  const due = payouts.filter((payout) => compareMoney(payout.amount, "0") > 0);
  if (due.length > 0) {
    await db.insert(refunds).values(
      due.map((payout) => ({
        tenantId: context.tenantId,
        returnId: ret.id,
        saleId: sale.id,
        employeeUserId: context.userId,
        shiftId: payout.method === "cash" ? shiftId : null,
        status: "completed",
        refundMethod: payout.method,
        amount: payout.amount,
        reference: payout.reference,
        refundedAt: now,
        processedAt: now,
      })),
    );
  }

  if (compareMoney(sale.total, "0") > 0) {
    const accrued = await db
      .select()
      .from(commissionRecords)
      .where(
        and(
          eq(commissionRecords.tenantId, context.tenantId),
          eq(commissionRecords.saleId, sale.id),
          eq(commissionRecords.status, "accrued"),
        ),
      );
    if (accrued.length > 0) {
      await db.insert(commissionRecords).values(
        accrued.map((record) => ({
          tenantId: record.tenantId,
          storeId: record.storeId,
          employeeUserId: record.employeeUserId,
          saleId: record.saleId,
          ruleId: record.ruleId,
          ruleVersion: record.ruleVersion,
          baseAmount: ret.total,
          rate: record.rate,
          commissionAmount: `-${prorateMoney(record.commissionAmount, ret.total, sale.total, 6)}`,
          currencyCode: record.currencyCode,
          status: "adjusted",
          adjustedBy: context.userId,
          adjustedAt: now,
          adjustmentReason: ret.kind,
        })),
      );
    }
  }

  await db
    .update(salesReturns)
    .set({
      status: "completed",
      completedAt: now,
      managerUserId: context.userId,
      managerApprovedAt: now,
    })
    .where(and(eq(salesReturns.id, ret.id), eq(salesReturns.tenantId, context.tenantId)));
}

async function audit(
  db: Db,
  context: SessionContext,
  ret: ReturnDto,
  action: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await recordAuditEvent(db, {
    tenantId: context.tenantId,
    storeId: ret.storeId,
    actorUserId: context.userId,
    actorType: "web",
    action,
    entityType: "sale",
    entityId: ret.saleId,
    metadata: { returnId: ret.id, total: ret.total, reason: ret.reason, ...metadata },
  });
}

export async function createReturn(
  sessionId: string,
  input: CreateReturnInput,
): Promise<ReturnDto> {
  return withSession(sessionId, async (db, context) => {
    const sale = await lockSale(db, context.tenantId, input.saleId);
    await requireStore(db, sale.storeId);

    const existing = await findReturn(db, context.tenantId, input.clientReturnId);
    if (existing) {
      if (existing.saleId !== sale.id) throw conflict("This return id is already in use.");
      return readReturn(db, context.tenantId, existing.id);
    }
    await insertReturn(db, context, sale, { ...input, id: input.clientReturnId, kind: "return" });
    const ret = await readReturn(db, context.tenantId, input.clientReturnId);
    await audit(db, context, ret, "sale.return_requested");
    return ret;
  });
}

export async function completeReturn(
  sessionId: string,
  returnId: string,
  input: { refundMethod: RefundMethod; shiftId: string | null; reference: string | null },
): Promise<ReturnDto> {
  return withSession(sessionId, async (db, context) => {
    requireManager(context);
    const found = await findReturn(db, context.tenantId, returnId);
    if (!found) throw missing();
    const sale = await lockSale(db, context.tenantId, found.saleId);
    await requireStore(db, sale.storeId);

    // Re-read under the lock: a double click must not pay twice.
    const ret = await readReturn(db, context.tenantId, returnId);
    if (ret.status === "completed") return ret;
    if (ret.status !== "requested") throw conflict("This return was rejected.");

    const shiftId = input.refundMethod === "cash" ? input.shiftId : null;
    if (shiftId) await requireDrawer(db, context, ret.storeId, shiftId, ret.total);
    await settle(
      db,
      context,
      ret,
      sale,
      [{ method: input.refundMethod, amount: ret.total, reference: input.reference }],
      shiftId,
    );
    await audit(db, context, ret, "sale.return_completed", {
      refundMethod: input.refundMethod,
      shiftId,
      disposition: ret.disposition,
    });
    return readReturn(db, context.tenantId, returnId);
  });
}

export async function rejectReturn(
  sessionId: string,
  returnId: string,
  rejectionReason: string,
): Promise<ReturnDto> {
  return withSession(sessionId, async (db, context) => {
    requireManager(context);
    const found = await findReturn(db, context.tenantId, returnId);
    if (!found) throw missing();
    await lockSale(db, context.tenantId, found.saleId);
    await requireStore(db, found.storeId);

    const ret = await readReturn(db, context.tenantId, returnId);
    if (ret.status === "rejected") return ret;
    if (ret.status !== "requested") throw conflict("This return is already completed.");
    await db
      .update(salesReturns)
      .set({ status: "rejected", rejectedAt: new Date(), managerUserId: context.userId })
      .where(and(eq(salesReturns.id, returnId), eq(salesReturns.tenantId, context.tenantId)));
    await audit(db, context, ret, "sale.return_rejected", { rejectionReason });
    return readReturn(db, context.tenantId, returnId);
  });
}

/** Reverses a whole sale, paying back each tender the way it was taken. */
export async function voidSale(
  sessionId: string,
  saleId: string,
  reason: string,
): Promise<ReturnDto> {
  return withSession(sessionId, async (db, context) => {
    requireManager(context);
    const sale = await lockSale(db, context.tenantId, saleId);
    await requireStore(db, sale.storeId);

    const prior = await db
      .select()
      .from(salesReturns)
      .where(
        and(
          eq(salesReturns.tenantId, context.tenantId),
          eq(salesReturns.saleId, saleId),
          ne(salesReturns.status, "rejected"),
        ),
      );
    const existing = prior.find((row) => row.kind === "void");
    if (existing) return readReturn(db, context.tenantId, existing.id);
    if (prior.length > 0) throw conflict("This sale already has a return and cannot be voided.");
    if (!sale.shiftId) throw conflict("This sale has no drawer. Record a return instead.");

    const taken = (method: RefundMethod) =>
      sumMoney(
        sale.tenders.filter((t) => t.tenderType === method).map((t) => t.amount),
        sale.currencyScale,
      );
    const cash = subtractMoney(taken("cash"), sale.changeTotal, sale.currencyScale);
    await requireDrawer(db, context, sale.storeId, sale.shiftId, cash);

    const id = randomUUID();
    await insertReturn(db, context, sale, {
      id,
      kind: "void",
      reason,
      disposition: "restock",
      lines: sale.lines.map((line) => ({ saleLineId: line.id, quantity: line.quantity })),
    });
    const ret = await readReturn(db, context.tenantId, id);
    await settle(
      db,
      context,
      ret,
      sale,
      [
        { method: "cash", amount: cash, reference: null },
        { method: "check", amount: taken("check"), reference: null },
        { method: "external_terminal", amount: taken("external_terminal"), reference: null },
      ],
      sale.shiftId,
    );
    await audit(db, context, ret, "sale.voided");
    return readReturn(db, context.tenantId, id);
  });
}

export async function getReturn(sessionId: string, returnId: string): Promise<ReturnDto> {
  return withSession(sessionId, (db, context) => readReturn(db, context.tenantId, returnId));
}

export async function listReturnsForSale(
  sessionId: string,
  saleId: string,
): Promise<ReturnDto[]> {
  return withSession(sessionId, async (db, context) => {
    const rows = await db
      .select()
      .from(salesReturns)
      .where(and(eq(salesReturns.tenantId, context.tenantId), eq(salesReturns.saleId, saleId)))
      .orderBy(asc(salesReturns.requestedAt));
    return toDtos(db, rows);
  });
}
