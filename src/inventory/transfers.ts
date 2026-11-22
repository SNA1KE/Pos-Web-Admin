import { sql } from "drizzle-orm";
import { inventoryBalances, inventoryMovements, inventoryTransfers, stores } from "@/db/schema";
import { randomUUID } from "crypto";
import type { Db } from "@/db/client";

export class TransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransferError";
  }
}

export class InsufficientStockError extends TransferError {
  constructor() {
    super("Insufficient stock at source store.");
  }
}

export class TransferNotFoundError extends TransferError {
  constructor() {
    super("Transfer not found.");
  }
}

export interface CreateTransferInput {
  fromStoreId: string;
  toStoreId: string;
  variantId: string;
  quantity: string;
  reference?: string;
  reason?: string;
  note?: string;
}

export async function createTransfer(db: Db, ctx: any, input: CreateTransferInput) {
  if (input.fromStoreId === input.toStoreId) {
    throw new TransferError("Source and destination stores must be different.");
  }

  const [fromStore] = await db
    .select()
    .from(stores)
    .where(sql`${stores.id} = ${input.fromStoreId} AND ${stores.tenantId} = ${ctx.tenantId} AND ${stores.deletedAt} IS NULL`)
    .limit(1);
  if (!fromStore) throw new TransferError("Source store not found or not authorized.");

  const [toStore] = await db
    .select()
    .from(stores)
    .where(sql`${stores.id} = ${input.toStoreId} AND ${stores.tenantId} = ${ctx.tenantId} AND ${stores.deletedAt} IS NULL`)
    .limit(1);
  if (!toStore) throw new TransferError("Destination store not found or not authorized.");

  const [transfer] = await db
    .insert(inventoryTransfers)
    .values({
      tenantId: ctx.tenantId,
      fromStoreId: input.fromStoreId,
      toStoreId: input.toStoreId,
      variantId: input.variantId,
      quantity: input.quantity,
      status: "draft",
      reference: input.reference,
      reason: input.reason,
      note: input.note,
      initiatedBy: ctx.userId,
      idempotencyKey: randomUUID(),
    })
    .returning();

  return transfer;
}

export async function dispatchTransfer(db: Db, ctx: any, transferId: string) {
  return await db.transaction(async (tx: any) => {
    const [transfer] = await tx
      .select()
      .from(inventoryTransfers)
      .where(sql`${inventoryTransfers.id} = ${transferId} AND ${inventoryTransfers.tenantId} = ${ctx.tenantId}`)
      .for("update")
      .limit(1);

    if (!transfer) throw new TransferNotFoundError();
    if (transfer.status !== "draft") throw new TransferError("Transfer cannot be dispatched in current status.");

    const [balance] = await tx
      .select()
      .from(inventoryBalances)
      .where(
        sql`${inventoryBalances.tenantId} = ${ctx.tenantId} AND ${inventoryBalances.storeId} = ${transfer.fromStoreId} AND ${inventoryBalances.variantId} = ${transfer.variantId}`
      )
      .for("update")
      .limit(1);

    const currentQty = balance ? parseFloat(balance.quantity) : 0;
    const transferQty = parseFloat(transfer.quantity);
    if (currentQty < transferQty) {
      throw new InsufficientStockError();
    }

    await tx
      .update(inventoryBalances)
      .set({
        quantity: sql`${inventoryBalances.quantity} - ${transfer.quantity}`,
        updatedAt: new Date(),
      })
      .where(
        sql`${inventoryBalances.tenantId} = ${ctx.tenantId} AND ${inventoryBalances.storeId} = ${transfer.fromStoreId} AND ${inventoryBalances.variantId} = ${transfer.variantId}`
      );

    if (balance) {
      await tx.insert(inventoryMovements).values({
        tenantId: ctx.tenantId,
        storeId: transfer.fromStoreId,
        variantId: transfer.variantId,
        adjustmentId: null,
        saleId: null,
        quantityDelta: sql`-${transfer.quantity}`,
        quantityBefore: balance.quantity,
        quantityAfter: sql`${balance.quantity} - ${transfer.quantity}`,
        reason: "Transfer dispatch",
        reference: transfer.reference,
        note: `Transfer to store ${transfer.toStoreId}`,
        actorUserId: ctx.userId,
      });
    }

    const [updated] = await tx
      .update(inventoryTransfers)
      .set({
        status: "dispatched",
        dispatchedBy: ctx.userId,
        dispatchedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(sql`${inventoryTransfers.id} = ${transferId}`)
      .returning();

    return updated;
  });
}

export async function receiveTransfer(db: Db, ctx: any, transferId: string) {
  return await db.transaction(async (tx: any) => {
    const [transfer] = await tx
      .select()
      .from(inventoryTransfers)
      .where(sql`${inventoryTransfers.id} = ${transferId} AND ${inventoryTransfers.tenantId} = ${ctx.tenantId}`)
      .for("update")
      .limit(1);

    if (!transfer) throw new TransferNotFoundError();
    if (transfer.status !== "dispatched") throw new TransferError("Transfer cannot be received in current status.");

    const [destBalance] = await tx
      .select()
      .from(inventoryBalances)
      .where(
        sql`${inventoryBalances.tenantId} = ${ctx.tenantId} AND ${inventoryBalances.storeId} = ${transfer.toStoreId} AND ${inventoryBalances.variantId} = ${transfer.variantId}`
      )
      .for("update")
      .limit(1);

    if (destBalance) {
      await tx
        .update(inventoryBalances)
        .set({
          quantity: sql`${inventoryBalances.quantity} + ${transfer.quantity}`,
          updatedAt: new Date(),
        })
        .where(
          sql`${inventoryBalances.tenantId} = ${ctx.tenantId} AND ${inventoryBalances.storeId} = ${transfer.toStoreId} AND ${inventoryBalances.variantId} = ${transfer.variantId}`
        );
    } else {
      await tx.insert(inventoryBalances).values({
        tenantId: ctx.tenantId,
        storeId: transfer.toStoreId,
        variantId: transfer.variantId,
        quantity: transfer.quantity,
      });
    }

    await tx.insert(inventoryMovements).values({
      tenantId: ctx.tenantId,
      storeId: transfer.toStoreId,
      variantId: transfer.variantId,
      adjustmentId: null,
      saleId: null,
      quantityDelta: transfer.quantity,
      quantityBefore: destBalance ? destBalance.quantity : "0",
      quantityAfter: destBalance ? sql`${destBalance.quantity} + ${transfer.quantity}` : transfer.quantity,
      reason: "Transfer receipt",
      reference: transfer.reference,
      note: `Transfer from store ${transfer.fromStoreId}`,
      actorUserId: ctx.userId,
    });

    const [updated] = await tx
      .update(inventoryTransfers)
      .set({
        status: "received",
        receivedBy: ctx.userId,
        receivedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(sql`${inventoryTransfers.id} = ${transferId}`)
      .returning();

    return updated;
  });
}
