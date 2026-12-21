import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { recordAuditEvent } from "@/audit/service";
import { normalizeSku } from "@/catalog/validation";
import { withSession, type Db, type SessionContext } from "@/db/client";
import { appendOutboxEvent } from "@/db/outbox";
import {
  inventoryBalances,
  inventoryMovements,
  inventoryTransfers,
  products,
  productVariants,
  stores,
} from "@/db/schema";

import { isInventoryWriter } from "./service";
import {
  addDecimals,
  isNegativeDecimal,
  isZeroDecimal,
  negateDecimal,
  normalizeDecimal,
} from "./validation";

/**
 * INV-02 store-to-store transfers.
 *
 * Stock leaves the source store when it is sent, and reaches the destination when
 * someone there receives it. Only an in-transit transfer can be received or cancelled.
 */

export class TransferError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
  ) {
    super(message);
    this.name = "TransferError";
  }
}

export interface SendTransferInput {
  /** Client-generated; repeating it returns the original transfer. */
  id: string;
  fromStoreId: string;
  toStoreId: string;
  sku: string;
  quantity: string;
  note: string | null;
}

export type TransferRow = typeof inventoryTransfers.$inferSelect;

function requireWriter(context: SessionContext): void {
  if (!isInventoryWriter(context.role)) {
    throw new TransferError("Only an owner or manager can move stock.", 403);
  }
}

async function requireStore(db: Db, storeId: string): Promise<void> {
  const result = await db.execute(
    sql`SELECT auth.actor_can_use_store(${storeId}::uuid) AS allowed`,
  );
  if ((result.rows as Array<{ allowed: boolean }>)[0]?.allowed !== true) {
    throw new TransferError("You cannot manage stock for this store.", 403);
  }
}

async function findTransfer(db: Db, tenantId: string, id: string, lock = false) {
  const query = db
    .select()
    .from(inventoryTransfers)
    .where(and(eq(inventoryTransfers.id, id), eq(inventoryTransfers.tenantId, tenantId)))
    .limit(1);
  return (await (lock ? query.for("update") : query))[0];
}

/** Changes one store's balance and writes the matching ledger row and sync event. */
async function moveStock(
  db: Db,
  context: SessionContext,
  transfer: TransferRow,
  storeId: string,
  delta: string,
  reason: string,
): Promise<void> {
  const key = and(
    eq(inventoryBalances.tenantId, context.tenantId),
    eq(inventoryBalances.storeId, storeId),
    eq(inventoryBalances.variantId, transfer.variantId),
  );
  await db
    .insert(inventoryBalances)
    .values({
      tenantId: context.tenantId,
      storeId,
      variantId: transfer.variantId,
      quantity: "0",
    })
    .onConflictDoNothing();
  const balance = (
    await db.select().from(inventoryBalances).where(key).for("update").limit(1)
  )[0]!;
  const before = normalizeDecimal(balance.quantity) ?? "0";
  const after = addDecimals(before, delta);
  if (isNegativeDecimal(after)) {
    throw new TransferError(`The sending store only has ${before} in stock.`, 409);
  }
  await db.update(inventoryBalances).set({ quantity: after, updatedAt: new Date() }).where(key);
  const movement = (
    await db
      .insert(inventoryMovements)
      .values({
        tenantId: context.tenantId,
        storeId,
        variantId: transfer.variantId,
        transferId: transfer.id,
        quantityDelta: delta,
        quantityBefore: before,
        quantityAfter: after,
        reason,
        note: transfer.note,
        actorUserId: context.userId,
      })
      .returning()
  )[0]!;
  await appendOutboxEvent(db, {
    eventType: "inventory.balance_changed",
    aggregateType: "inventory",
    aggregateId: transfer.variantId,
    payload: {
      v: 1,
      movementId: movement.id,
      storeId,
      variantId: transfer.variantId,
      delta,
      resultingBalance: after,
      reason,
      sourceType: "transfer",
      sourceId: transfer.id,
      createdAt: movement.createdAt.toISOString(),
    },
  });
}

function audit(db: Db, context: SessionContext, transfer: TransferRow, storeId: string, verb: string) {
  return recordAuditEvent(db, {
    tenantId: context.tenantId,
    storeId,
    actorUserId: context.userId,
    actorType: "web",
    action: `inventory.transfer_${verb}`,
    entityType: "inventory_transfer",
    entityId: transfer.id,
    metadata: {
      fromStoreId: transfer.fromStoreId,
      toStoreId: transfer.toStoreId,
      variantId: transfer.variantId,
      quantity: transfer.quantity,
    },
  });
}

export async function sendTransfer(
  sessionId: string,
  input: SendTransferInput,
): Promise<TransferRow> {
  return withSession(sessionId, async (db, context) => {
    requireWriter(context);
    const quantity = normalizeDecimal(input.quantity);
    if (!quantity || isZeroDecimal(quantity)) {
      throw new TransferError("Enter a quantity greater than zero.", 400);
    }
    if (input.fromStoreId === input.toStoreId) {
      throw new TransferError("Choose two different stores.", 400);
    }
    await requireStore(db, input.fromStoreId);

    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}:transfer:${input.id}`}, 0))`,
    );
    const existing = await findTransfer(db, context.tenantId, input.id);
    if (existing) return existing;

    const destination = await db
      .select({ id: stores.id })
      .from(stores)
      .where(
        and(
          eq(stores.id, input.toStoreId),
          eq(stores.tenantId, context.tenantId),
          sql`${stores.deletedAt} is null`,
        ),
      )
      .limit(1);
    if (!destination[0]) throw new TransferError("Destination store not found.", 404);

    const variant = (
      await db
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.tenantId, context.tenantId),
            eq(productVariants.sku, normalizeSku(input.sku) ?? ""),
            sql`${productVariants.archivedAt} is null`,
          ),
        )
        .limit(1)
    )[0];
    if (!variant) throw new TransferError("No product has that SKU.", 404);

    const transfer = (
      await db
        .insert(inventoryTransfers)
        .values({
          id: input.id,
          tenantId: context.tenantId,
          fromStoreId: input.fromStoreId,
          toStoreId: input.toStoreId,
          variantId: variant.id,
          quantity,
          note: input.note,
          sentBy: context.userId,
        })
        .returning()
    )[0]!;
    await moveStock(db, context, transfer, transfer.fromStoreId, negateDecimal(quantity), "Transfer sent");
    await audit(db, context, transfer, transfer.fromStoreId, "sent");
    return transfer;
  });
}

/** Receiving happens at the destination; cancelling returns the stock to the source. */
export async function closeTransfer(
  sessionId: string,
  transferId: string,
  outcome: "received" | "cancelled",
): Promise<TransferRow> {
  return withSession(sessionId, async (db, context) => {
    requireWriter(context);
    const transfer = await findTransfer(db, context.tenantId, transferId, true);
    if (!transfer) throw new TransferError("Transfer not found.", 404);
    const storeId = outcome === "received" ? transfer.toStoreId : transfer.fromStoreId;
    await requireStore(db, storeId);
    if (transfer.status === outcome) return transfer;
    if (transfer.status !== "in_transit") {
      throw new TransferError(`This transfer was already ${transfer.status}.`, 409);
    }
    const quantity = normalizeDecimal(transfer.quantity)!;
    await moveStock(
      db,
      context,
      transfer,
      storeId,
      quantity,
      outcome === "received" ? "Transfer received" : "Transfer cancelled",
    );
    const closed = (
      await db
        .update(inventoryTransfers)
        .set({ status: outcome, closedBy: context.userId, closedAt: new Date() })
        .where(
          and(
            eq(inventoryTransfers.id, transfer.id),
            eq(inventoryTransfers.tenantId, context.tenantId),
          ),
        )
        .returning()
    )[0]!;
    await audit(db, context, closed, storeId, outcome);
    return closed;
  });
}

/** Most recent transfers first. ponytail: last 100 only, add paging when a shop needs it. */
export async function listTransfers(sessionId: string) {
  return withSession(sessionId, async (db, context) => {
    requireWriter(context);
    const from = alias(stores, "from_store");
    const to = alias(stores, "to_store");
    const rows = await db
      .select({
        id: inventoryTransfers.id,
        status: inventoryTransfers.status,
        quantity: inventoryTransfers.quantity,
        note: inventoryTransfers.note,
        sentAt: inventoryTransfers.sentAt,
        fromStore: from.name,
        toStore: to.name,
        sku: productVariants.sku,
        product: products.name,
        variant: productVariants.name,
      })
      .from(inventoryTransfers)
      .innerJoin(from, eq(from.id, inventoryTransfers.fromStoreId))
      .innerJoin(to, eq(to.id, inventoryTransfers.toStoreId))
      .innerJoin(productVariants, eq(productVariants.id, inventoryTransfers.variantId))
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(eq(inventoryTransfers.tenantId, context.tenantId))
      .orderBy(desc(inventoryTransfers.sentAt))
      .limit(100);
    return rows.map((row) => ({
      ...row,
      quantity: normalizeDecimal(row.quantity) ?? row.quantity,
      sentAt: row.sentAt.toISOString(),
    }));
  });
}
