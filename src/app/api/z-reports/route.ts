import { and, eq, sql, sum } from "drizzle-orm";

import { jsonError, jsonOk } from "@/auth/http";
import { getCurrentPrincipal } from "@/auth/principal";
import { withSession } from "@/db/client";
import { sales, saleTenders } from "@/db/schema/sales";
import { shiftEvents, shifts } from "@/db/schema/shifts";
import { addMoney, normalizeDecimal } from "@/sales/money";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function storedNumeric(value: unknown): string {
  return typeof value === "string" ? normalizeDecimal(value) : "0";
}

export async function POST(request: Request): Promise<Response> {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }

  if (!body || typeof body !== "object") {
    return jsonError("Request body must be an object.", 400);
  }

  const { storeId, shiftId, countedCash, note } = body as {
    storeId?: unknown;
    shiftId?: unknown;
    countedCash?: unknown;
    note?: unknown;
  };

  if (typeof storeId !== "string" || !isUuid(storeId)) {
    return jsonError("storeId is required and must be a valid UUID.", 400);
  }
  if (typeof countedCash !== "string") {
    return jsonError("countedCash is required.", 400);
  }
  if (shiftId !== undefined && (typeof shiftId !== "string" || !isUuid(shiftId))) {
    return jsonError("shiftId must be a valid UUID if provided.", 400);
  }
  if (note !== undefined && typeof note !== "string") {
    return jsonError("note must be a string if provided.", 400);
  }

  return withSession(principal.sessionId, async (db, context) => {
    try {
      const closedCondition = shiftId
        ? eq(shifts.id, shiftId)
        : and(eq(shifts.storeId, storeId), eq(shifts.status, "closed"));
      const existing = await db
        .select()
        .from(shifts)
        .where(and(eq(shifts.tenantId, context.tenantId), closedCondition))
        .limit(1);

      if (existing[0]) {
        const row = existing[0];
        return jsonOk({
          id: row.id,
          storeId,
          shiftId: row.id,
          status: "finalized",
          openedAt: row.openedAt.toISOString(),
          closedAt: row.closedAt?.toISOString() ?? null,
          countedCash: storedNumeric(row.closingCountedCash),
          expectedCash: storedNumeric(row.expectedCash),
          variance: storedNumeric(row.variance),
          note: note ?? row.closingNote,
          closedBy: row.closedByUserId,
          transactionCount: 0,
          tenderTotals: {},
          currencyCode: row.currencyCode,
          generationTimestamp: new Date().toISOString(),
          stableReportIdentifier: `Z-${storeId}-${row.id}`,
        });
      }

      const openCondition = shiftId
        ? eq(shifts.id, shiftId)
        : and(eq(shifts.storeId, storeId), eq(shifts.status, "open"));
      const target = await db
        .select()
        .from(shifts)
        .where(and(eq(shifts.tenantId, context.tenantId), openCondition))
        .limit(1);
      const shift = target[0];
      if (!shift) {
        return jsonError("No open shift found for the specified store and shiftId.", 404);
      }

      const shiftEnd = shift.closedAt ?? new Date();
      const cashResult = await db
        .select({ total: sum(saleTenders.amount) })
        .from(saleTenders)
        .innerJoin(sales, eq(saleTenders.saleId, sales.id))
        .where(
          and(
            eq(saleTenders.tenantId, context.tenantId),
            eq(sales.storeId, storeId),
            eq(saleTenders.tenderType, "cash"),
            sql`${sales.serverCreatedAt} >= ${shift.openedAt} and ${sales.serverCreatedAt} <= ${shiftEnd}`,
          ),
        );
      const changeResult = await db
        .select({ total: sum(sales.changeTotal) })
        .from(sales)
        .where(
          and(
            eq(sales.tenantId, context.tenantId),
            eq(sales.storeId, storeId),
            sql`${sales.serverCreatedAt} >= ${shift.openedAt} and ${sales.serverCreatedAt} <= ${shiftEnd}`,
          ),
        );

      const expectedCash = addMoney(
        addMoney(storedNumeric(shift.openingFloat), storedNumeric(cashResult[0]?.total), shift.currencyScale),
        `-${storedNumeric(changeResult[0]?.total)}`,
        shift.currencyScale,
      );
      const counted = normalizeDecimal(countedCash);
      const variance = addMoney(counted, `-${expectedCash}`, shift.currencyScale);
      const now = new Date();

      await db
        .update(shifts)
        .set({
          status: "closed",
          closingCountedCash: counted,
          expectedCash,
          variance,
          closedAt: now,
          closedByUserId: context.userId,
          closingNote: note,
        })
        .where(and(eq(shifts.id, shift.id), eq(shifts.tenantId, context.tenantId)));

      await db.insert(shiftEvents).values({
        tenantId: context.tenantId,
        storeId,
        shiftId: shift.id,
        eventType: "closed",
        actorUserId: context.userId,
        deviceId: shift.deviceId,
        metadata: { note, countedCash: counted, expectedCash, variance },
      });

      return jsonOk({
        id: shift.id,
        storeId,
        shiftId: shift.id,
        status: "finalized",
        openedAt: shift.openedAt.toISOString(),
        closedAt: now.toISOString(),
        countedCash: counted,
        expectedCash,
        variance,
        note: note ?? null,
        closedBy: context.userId,
        transactionCount: 0,
        tenderTotals: { cash: storedNumeric(cashResult[0]?.total) },
        currencyCode: shift.currencyCode,
        generationTimestamp: now.toISOString(),
        stableReportIdentifier: `Z-${storeId}-${shift.id}-${now.getTime()}`,
      });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : "Unknown error.", 500);
    }
  });
}
