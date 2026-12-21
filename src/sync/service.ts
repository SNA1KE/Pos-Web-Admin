import { and, asc, eq, gt } from "drizzle-orm";
import { sql } from "drizzle-orm";

import { randomUUID } from "node:crypto";
import { withDevice, type Db } from "@/db/client";
import { inventoryBalances, outboxEvents, syncCounters } from "@/db/schema";

/**
 * Catalog pull for registered POS devices (SYNC-01).
 *
 * The cursor is the approved per-tenant transactional-outbox counter, never `xid8`,
 * a timestamp or a WAL position. Positions are assigned under a row lock in the same
 * transaction as the catalog write (see `src/db/outbox.ts`), so they become visible
 * in commit order and committed positions form a prefix. Paging is therefore stable:
 *
 *   WHERE sync_position > cursor ORDER BY sync_position LIMIT n + 1
 *
 * Reading `n + 1` rows makes `hasMore` exact without an extra count. A crash or an
 * unacknowledged page simply re-delivers events; this endpoint is at-least-once, not
 * exactly-once. Clients must apply events idempotently.
 */

export const CATALOG_SYNC_SCHEMA_VERSION = 1;
export const DEFAULT_CATALOG_PAGE_SIZE = 100;
export const MAX_CATALOG_PAGE_SIZE = 500;

export interface CatalogSyncEvent {
  /** Bigint outbox position, serialized as a decimal string. */
  position: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface CatalogSyncPage {
  schemaVersion: number;
  /** Decimal string; send back as `cursor` to continue. */
  cursor: string;
  hasMore: boolean;
  storeId: string;
  events: CatalogSyncEvent[];
}

export interface CatalogSyncQuery {
  cursor: number;
  limit: number;
}

export async function getCatalogChanges(
  tokenHash: string,
  query: CatalogSyncQuery,
): Promise<CatalogSyncPage> {
  return withDevice(tokenHash, async (db, context) => {
    // Observability only; it is not part of the cursor contract.
    await db.execute(sql`SELECT auth.touch_current_device()`);

    const rows = await readEvents(db, context.tenantId, query.cursor, query.limit + 1, ["product"]);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const cursor = page.length > 0 ? page[page.length - 1].syncPosition : query.cursor;

    return {
      schemaVersion: CATALOG_SYNC_SCHEMA_VERSION,
      cursor: String(cursor),
      hasMore,
      storeId: context.storeId,
      events: page.map((row) => ({
        position: String(row.syncPosition),
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        payload: row.payload,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}

/**
 * Unified event pull (E2E-23B). Returns ALL outbox events for the tenant (product,
 * inventory, sale, ...) ordered by the per-tenant sync position. Uses the same
 * cursor and pagination contract as the catalog endpoint. No second counter.
 */
export const EVENTS_SYNC_SCHEMA_VERSION = 1;
export const DEFAULT_EVENTS_PAGE_SIZE = 100;
export const MAX_EVENTS_PAGE_SIZE = 500;

export interface EventsSyncQuery {
  cursor: number;
  limit: number;
}

export async function getSyncEvents(
  tokenHash: string,
  query: EventsSyncQuery,
): Promise<CatalogSyncPage> {
  return withDevice(tokenHash, async (db, context) => {
    await db.execute(sql`SELECT auth.touch_current_device()`);

    const rows = await readEvents(db, context.tenantId, query.cursor, query.limit + 1);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const cursor = page.length > 0 ? page[page.length - 1].syncPosition : query.cursor;

    return {
      schemaVersion: EVENTS_SYNC_SCHEMA_VERSION,
      cursor: String(cursor),
      hasMore,
      storeId: context.storeId,
      events: page.map((row) => ({
        position: String(row.syncPosition),
        eventType: row.eventType,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        payload: row.payload,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}

export const INVENTORY_SNAPSHOT_SCHEMA_VERSION = 1;

export interface InventorySnapshotBalance {
  variantId: string;
  quantity: string;
  lowStockThreshold: string | null;
}

export interface InventorySnapshot {
  schemaVersion: number;
  snapshotId: string;
  storeId: string;
  cursorWatermark: string;
  balances: InventorySnapshotBalance[];
}

export async function getInventorySnapshot(
  tokenHash: string,
): Promise<InventorySnapshot> {
  return withDevice(
    tokenHash,
    async (db, context) => {
      await db.execute(sql`SELECT auth.touch_current_device()`);

      // Consistent read: balances + watermark in the same transaction (REPEATABLE READ).
      const balances = await db
        .select()
        .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, context.storeId),
        ),
      );

    // Watermark = highest sync position visible to this transaction. The counter column is
    // named next_position but holds the last position handed out (the first event gets 1).
    const counterRows = await db
      .select()
      .from(syncCounters)
      .where(eq(syncCounters.tenantId, context.tenantId))
      .limit(1);
    const watermark = BigInt(counterRows[0]?.nextPosition ?? 0);

    return {
      schemaVersion: INVENTORY_SNAPSHOT_SCHEMA_VERSION,
      snapshotId: randomUUID(),
      storeId: context.storeId,
      cursorWatermark: String(watermark),
      balances: balances.map((b) => ({
        variantId: b.variantId,
        quantity: b.quantity,
        lowStockThreshold: b.lowStockThreshold,
      })),
    };
  },
  { isolationLevel: "REPEATABLE READ" },
  );
}

async function readEvents(
  db: Db,
  tenantId: string,
  cursor: number,
  limit: number,
  aggregateTypes?: string[],
): Promise<Array<typeof outboxEvents.$inferSelect>> {
  const conditions = [
    eq(outboxEvents.tenantId, tenantId),
    gt(outboxEvents.syncPosition, cursor),
  ];
  if (aggregateTypes && aggregateTypes.length > 0) {
    // drizzle inArray
    const { inArray } = await import("drizzle-orm");
    conditions.push(inArray(outboxEvents.aggregateType, aggregateTypes));
  }
  return db
    .select()
    .from(outboxEvents)
    .where(and(...conditions))
    .orderBy(asc(outboxEvents.syncPosition))
    .limit(limit);
}
