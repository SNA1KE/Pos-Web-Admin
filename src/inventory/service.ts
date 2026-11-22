import { createHash } from "node:crypto";

import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";

import { withSession, type Db, type SessionContext } from "@/db/client";
import { appendOutboxEvent } from "@/db/outbox";
import {
  inventoryAdjustments,
  inventoryBalances,
  inventoryMovements,
  productVariants,
  products,
  stores,
} from "@/db/schema";

import {
  addDecimals,
  isNegativeDecimal,
  negateDecimal,
  normalizeDecimal,
  type AdjustmentInput,
  type MovementListQuery,
  type StockListQuery,
} from "./validation";

/**
 * Inventory domain service.
 *
 * Every exported function receives a *session id*, never a tenant or actor id. The
 * database proves the session and `withSession()` builds the transaction. Queries
 * still filter tenant explicitly for deterministic behavior, while RLS remains the
 * security boundary.
 *
 * The balance and the append-only movement are written in one transaction, after a
 * `SELECT ... FOR UPDATE` on the balance row. A per-idempotency-key advisory lock
 * serializes retries, and the unique request index is the database backstop.
 */

export class InventoryForbiddenError extends Error {
  constructor(message = "Your role cannot adjust inventory.") {
    super(message);
    this.name = "InventoryForbiddenError";
  }
}

export class InventoryStoreNotFoundError extends Error {
  constructor(message = "Store not found in this business.") {
    super(message);
    this.name = "InventoryStoreNotFoundError";
  }
}

export class InventoryVariantNotFoundError extends Error {
  constructor(message = "Product variant not found in this business.") {
    super(message);
    this.name = "InventoryVariantNotFoundError";
  }
}

export class InventoryInsufficientStockError extends Error {
  constructor(message = "The adjustment would make stock negative.") {
    super(message);
    this.name = "InventoryInsufficientStockError";
  }
}

export class InventoryConflictError extends Error {
  constructor(message = "This idempotency key was already used with different details.") {
    super(message);
    this.name = "InventoryConflictError";
  }
}

export class InventoryIntegrityError extends Error {
  constructor(message = "Inventory state is inconsistent.") {
    super(message);
    this.name = "InventoryIntegrityError";
  }
}

export interface InventoryStore {
  id: string;
  name: string;
}

export interface StockItemDto {
  storeId: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  /** Exact decimal string; never a JSON number. */
  quantity: string;
  lowStockThreshold: string | null;
  isLowStock: boolean;
  updatedAt: string | null;
  productArchived: boolean;
  variantArchived: boolean;
}

export interface StockListResult {
  store: InventoryStore;
  items: StockItemDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface MovementDto {
  id: string;
  adjustmentId: string | null;
  variantId: string;
  storeId: string;
  quantityDelta: string;
  quantityBefore: string;
  quantityAfter: string;
  reason: string;
  reference: string | null;
  note: string | null;
  actorUserId: string;
  createdAt: string;
}

export interface MovementListResult {
  items: MovementDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdjustmentResult {
  movement: MovementDto;
  balanceAfter: string;
  /** True when the same idempotency key + fingerprint already committed. */
  idempotentReplay: boolean;
}

const INVENTORY_WRITE_ROLES = new Set(["owner", "manager"]);

export function isInventoryWriter(role: string): boolean {
  return INVENTORY_WRITE_ROLES.has(role);
}

function assertCanWrite(context: SessionContext): void {
  if (!isInventoryWriter(context.role)) {
    throw new InventoryForbiddenError();
  }
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function normalizeDbQuantity(value: string): string {
  const normalized = normalizeDecimal(value);
  if (normalized === null) {
    throw new InventoryIntegrityError("Stored inventory quantity is not a valid decimal.");
  }
  return normalized;
}

function normalizeDbDecimal(value: string): string {
  const negative = value.startsWith("-");
  const normalized = normalizeDecimal(negative ? value.slice(1) : value);
  if (normalized === null) {
    throw new InventoryIntegrityError("Stored inventory value is not a valid decimal.");
  }
  return negative && normalized !== "0" ? `-${normalized}` : normalized;
}

function buildSearchFilter(query: string): SQL {
  // position() treats `%` and `_` literally, unlike LIKE/ILIKE.
  return sql`(
    position(lower(${query}) in lower(${products.name})) > 0
    or position(lower(${query}) in lower(${productVariants.name})) > 0
    or position(lower(${query}) in lower(${productVariants.sku})) > 0
    or position(lower(${query}) in lower(coalesce(${productVariants.barcode}, ''))) > 0
  )`;
}

function stockIsLowSql(): SQL {
  return sql`${inventoryBalances.lowStockThreshold} is not null
    and coalesce(${inventoryBalances.quantity}, 0) <= ${inventoryBalances.lowStockThreshold}`;
}

function adjustmentFingerprint(
  context: SessionContext,
  input: AdjustmentInput,
): string {
  const canonical = JSON.stringify({
    v: 1,
    actorUserId: context.userId,
    storeId: input.storeId,
    variantId: input.variantId,
    direction: input.direction,
    quantity: input.quantity,
    reason: input.reason,
    reference: input.reference,
    note: input.note,
    lowStockThreshold: input.lowStockThreshold === undefined ? "__keep__" : input.lowStockThreshold,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

async function getStoreOrThrow(
  db: Db,
  context: SessionContext,
  storeId: string,
): Promise<InventoryStore> {
  const rows = await db
    .select({ id: stores.id, name: stores.name })
    .from(stores)
    .where(
      and(
        eq(stores.id, storeId),
        eq(stores.tenantId, context.tenantId),
        isNull(stores.deletedAt),
      ),
    )
    .limit(1);

  const store = rows[0];
  if (!store) {
    throw new InventoryStoreNotFoundError();
  }
  return store;
}

async function getVariantOrThrow(
  db: Db,
  context: SessionContext,
  variantId: string,
  options: { requireAdjustable: boolean },
): Promise<{ id: string }> {
  const filters: SQL[] = [
    eq(productVariants.id, variantId),
    eq(productVariants.tenantId, context.tenantId),
  ];
  if (options.requireAdjustable) {
    filters.push(isNull(productVariants.archivedAt), isNull(products.archivedAt));
  }

  const rows = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.id, productVariants.productId),
        eq(products.tenantId, productVariants.tenantId),
      ),
    )
    .where(and(...filters))
    .limit(1);

  if (!rows[0]) {
    throw new InventoryVariantNotFoundError();
  }
  return rows[0];
}

function toStockItem(row: {
  storeId: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  barcode: string | null;
  quantity: string;
  lowStockThreshold: string | null;
  isLowStock: boolean;
  updatedAt: Date | null;
  productArchived: boolean;
  variantArchived: boolean;
}): StockItemDto {
  return {
    storeId: row.storeId,
    productId: row.productId,
    variantId: row.variantId,
    productName: row.productName,
    variantName: row.variantName,
    sku: row.sku,
    barcode: row.barcode,
    quantity: normalizeDbQuantity(row.quantity),
    lowStockThreshold:
      row.lowStockThreshold === null ? null : normalizeDbQuantity(row.lowStockThreshold),
    isLowStock: row.isLowStock,
    updatedAt: toIso(row.updatedAt),
    productArchived: row.productArchived,
    variantArchived: row.variantArchived,
  };
}

function toMovementDto(row: typeof inventoryMovements.$inferSelect): MovementDto {
  return {
    id: row.id,
    adjustmentId: row.adjustmentId,
    variantId: row.variantId,
    storeId: row.storeId,
    quantityDelta: normalizeDbDecimal(row.quantityDelta),
    quantityBefore: normalizeDbQuantity(row.quantityBefore),
    quantityAfter: normalizeDbQuantity(row.quantityAfter),
    reason: row.reason,
    reference: row.reference,
    note: row.note,
    actorUserId: row.actorUserId,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listInventoryStores(sessionId: string): Promise<InventoryStore[]> {
  return withSession(sessionId, async (db) => {
    return db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(isNull(stores.deletedAt))
      .orderBy(asc(stores.name), asc(stores.id));
  });
}

export async function listStock(
  sessionId: string,
  query: StockListQuery,
): Promise<StockListResult> {
  return withSession(sessionId, async (db, context) => {
    const store = await getStoreOrThrow(db, context, query.storeId);

    const filters: SQL[] = [
      eq(productVariants.tenantId, context.tenantId),
      eq(products.tenantId, context.tenantId),
      isNull(productVariants.archivedAt),
      isNull(products.archivedAt),
    ];
    if (query.query) {
      filters.push(buildSearchFilter(query.query));
    }
    if (query.lowStockOnly) {
      filters.push(stockIsLowSql());
    }
    const where = and(...filters);

    const totalRows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.tenantId, productVariants.tenantId),
        ),
      )
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, query.storeId),
          eq(inventoryBalances.variantId, productVariants.id),
        ),
      )
      .where(where);
    const total = totalRows[0]?.total ?? 0;

    const rows = await db
      .select({
        storeId: sql<string>`${query.storeId}::uuid`,
        productId: productVariants.productId,
        variantId: productVariants.id,
        productName: products.name,
        variantName: productVariants.name,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        quantity: sql<string>`coalesce(${inventoryBalances.quantity}, 0)`,
        lowStockThreshold: inventoryBalances.lowStockThreshold,
        isLowStock: sql<boolean>`${stockIsLowSql()}`,
        updatedAt: inventoryBalances.updatedAt,
        productArchived: sql<boolean>`${products.archivedAt} is not null`,
        variantArchived: sql<boolean>`${productVariants.archivedAt} is not null`,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.tenantId, productVariants.tenantId),
        ),
      )
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, query.storeId),
          eq(inventoryBalances.variantId, productVariants.id),
        ),
      )
      .where(where)
      .orderBy(asc(products.name), asc(productVariants.name), asc(productVariants.sku))
      .limit(query.limit)
      .offset(query.offset);

    return {
      store,
      items: rows.map(toStockItem),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

export async function getStockItem(
  sessionId: string,
  storeId: string,
  variantId: string,
): Promise<StockItemDto> {
  return withSession(sessionId, async (db, context) => {
    await getStoreOrThrow(db, context, storeId);

    const rows = await db
      .select({
        storeId: sql<string>`${storeId}::uuid`,
        productId: productVariants.productId,
        variantId: productVariants.id,
        productName: products.name,
        variantName: productVariants.name,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        quantity: sql<string>`coalesce(${inventoryBalances.quantity}, 0)`,
        lowStockThreshold: inventoryBalances.lowStockThreshold,
        isLowStock: sql<boolean>`${stockIsLowSql()}`,
        updatedAt: inventoryBalances.updatedAt,
        productArchived: sql<boolean>`${products.archivedAt} is not null`,
        variantArchived: sql<boolean>`${productVariants.archivedAt} is not null`,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.id, productVariants.productId),
          eq(products.tenantId, productVariants.tenantId),
        ),
      )
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, storeId),
          eq(inventoryBalances.variantId, productVariants.id),
        ),
      )
      .where(
        and(
          eq(productVariants.id, variantId),
          eq(productVariants.tenantId, context.tenantId),
          eq(products.tenantId, context.tenantId),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new InventoryVariantNotFoundError();
    }
    return toStockItem(row);
  });
}

export async function listMovements(
  sessionId: string,
  query: MovementListQuery,
): Promise<MovementListResult> {
  return withSession(sessionId, async (db, context) => {
    await getStoreOrThrow(db, context, query.storeId);
    await getVariantOrThrow(db, context, query.variantId, { requireAdjustable: false });

    const filters = and(
      eq(inventoryMovements.tenantId, context.tenantId),
      eq(inventoryMovements.storeId, query.storeId),
      eq(inventoryMovements.variantId, query.variantId),
    );

    const totalRows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(inventoryMovements)
      .where(filters);
    const total = totalRows[0]?.total ?? 0;

    const rows = await db
      .select()
      .from(inventoryMovements)
      .where(filters)
      .orderBy(desc(inventoryMovements.createdAt), desc(inventoryMovements.id))
      .limit(query.limit)
      .offset(query.offset);

    return {
      items: rows.map(toMovementDto),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

export async function recordAdjustment(
  sessionId: string,
  input: AdjustmentInput,
): Promise<AdjustmentResult> {
  return withSession(sessionId, async (db, context) => {
    assertCanWrite(context);

    const quantityDelta =
      input.direction === "increase" ? input.quantity : negateDecimal(input.quantity);
    const fingerprint = adjustmentFingerprint(context, input);
    const lockKey = `${context.tenantId}:inventory-adjustment:${input.idempotencyKey}`;

    // Serializes concurrent retries of the same logical request. The unique index
    // below remains the database-level backstop if this lock is ever removed.
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

    const existingRows = await db
      .select()
      .from(inventoryAdjustments)
      .where(
        and(
          eq(inventoryAdjustments.tenantId, context.tenantId),
          eq(inventoryAdjustments.clientRequestId, input.idempotencyKey),
        ),
      )
      .limit(1);
    const existing = existingRows[0];

    if (existing) {
      if (existing.requestFingerprint !== fingerprint) {
        throw new InventoryConflictError();
      }
      const movementRows = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.tenantId, context.tenantId),
            eq(inventoryMovements.adjustmentId, existing.id),
          ),
        )
        .limit(1);
      const movement = movementRows[0];
      if (!movement) {
        throw new InventoryIntegrityError("The original adjustment has no movement record.");
      }
      return {
        movement: toMovementDto(movement),
        balanceAfter: normalizeDbQuantity(movement.quantityAfter),
        idempotentReplay: true,
      };
    }

    // Only a new request needs the current store/variant to be adjustable. A retry
    // can still replay if the variant was archived after the original commit.
    await getStoreOrThrow(db, context, input.storeId);
    await getVariantOrThrow(db, context, input.variantId, { requireAdjustable: true });

    await db
      .insert(inventoryBalances)
      .values({
        tenantId: context.tenantId,
        storeId: input.storeId,
        variantId: input.variantId,
        quantity: "0",
        lowStockThreshold: input.lowStockThreshold ?? null,
      })
      .onConflictDoNothing();

    const balanceRows = await db
      .select()
      .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, input.storeId),
          eq(inventoryBalances.variantId, input.variantId),
        ),
      )
      .for("update")
      .limit(1);
    const balance = balanceRows[0];
    if (!balance) {
      throw new InventoryIntegrityError("Inventory balance could not be locked.");
    }

    const quantityBefore = normalizeDbQuantity(balance.quantity);
    const quantityAfter = addDecimals(quantityBefore, quantityDelta);
    if (isNegativeDecimal(quantityAfter)) {
      throw new InventoryInsufficientStockError();
    }

    const threshold =
      input.lowStockThreshold === undefined
        ? balance.lowStockThreshold
        : input.lowStockThreshold;

    const adjustmentRows = await db
      .insert(inventoryAdjustments)
      .values({
        tenantId: context.tenantId,
        storeId: input.storeId,
        variantId: input.variantId,
        clientRequestId: input.idempotencyKey,
        requestFingerprint: fingerprint,
        quantityDelta,
        lowStockThreshold: threshold,
        reason: input.reason,
        reference: input.reference,
        note: input.note,
        actorUserId: context.userId,
      })
      .returning();
    const adjustment = adjustmentRows[0];
    if (!adjustment) {
      throw new InventoryIntegrityError("The adjustment request could not be recorded.");
    }

    const movementRows = await db
      .insert(inventoryMovements)
      .values({
        tenantId: context.tenantId,
        storeId: input.storeId,
        variantId: input.variantId,
        adjustmentId: adjustment.id,
        quantityDelta,
        quantityBefore,
        quantityAfter,
        reason: input.reason,
        reference: input.reference,
        note: input.note,
        actorUserId: context.userId,
      })
      .returning();
    const movement = movementRows[0];
    if (!movement) {
      throw new InventoryIntegrityError("The inventory movement could not be recorded.");
    }

    await db
      .update(inventoryBalances)
      .set({ quantity: quantityAfter, lowStockThreshold: threshold, updatedAt: new Date() })
      .where(
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, input.storeId),
          eq(inventoryBalances.variantId, input.variantId),
        ),
      );

    await appendOutboxEvent(db, {
      eventType: "inventory.adjusted",
      aggregateType: "inventory",
      aggregateId: input.variantId,
      payload: {
        adjustmentId: adjustment.id,
        movementId: movement.id,
        storeId: input.storeId,
        variantId: input.variantId,
        quantityDelta,
        quantityBefore,
        quantityAfter,
        lowStockThreshold: threshold,
        reason: input.reason,
        reference: input.reference,
        note: input.note,
        actorUserId: context.userId,
        createdAt: movement.createdAt.toISOString(),
      },
    });

    await appendOutboxEvent(db, {
      eventType: "inventory.balance_changed",
      aggregateType: "inventory",
      aggregateId: input.variantId,
      payload: {
        v: 1,
        movementId: movement.id,
        storeId: input.storeId,
        variantId: input.variantId,
        delta: quantityDelta,
        resultingBalance: quantityAfter,
        reason: input.reason,
        sourceType: "adjustment",
        sourceId: adjustment.id,
        createdAt: movement.createdAt.toISOString(),
      },
    });

    return {
      movement: toMovementDto(movement),
      balanceAfter: quantityAfter,
      idempotentReplay: false,
    };
  });
}
