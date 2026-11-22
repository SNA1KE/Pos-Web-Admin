import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { archiveProduct, createProduct } from "../../src/catalog/service";
import { closePool } from "../../src/db/client";
import {
  getStockItem,
  InventoryConflictError,
  InventoryForbiddenError,
  InventoryInsufficientStockError,
  InventoryStoreNotFoundError,
  InventoryVariantNotFoundError,
  listInventoryStores,
  listMovements,
  listStock,
  recordAdjustment,
} from "../../src/inventory/service";
import {
  addDecimals,
  normalizeDecimal,
  type AdjustmentInput,
} from "../../src/inventory/validation";
import {
  asOwnerWithSession,
  createOwnerPool,
  createSessionFor,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  STORE_B,
  TENANT_A,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

function adjustment(
  variantId: string,
  overrides: Partial<AdjustmentInput> = {},
): AdjustmentInput {
  return {
    storeId: STORE_A,
    variantId,
    direction: "increase",
    quantity: "1",
    reason: "Manual adjustment",
    reference: null,
    note: null,
    idempotencyKey: randomUUID(),
    lowStockThreshold: undefined,
    ...overrides,
  };
}

async function seedVariant(
  name = "Espresso beans",
  sku = "ESP-250",
  barcode: string | null = "0123456789012",
) {
  const product = await createProduct(SESSION_A, {
    name,
    description: null,
    variants: [
      {
        id: null,
        name: "250 g",
        sku,
        barcode,
        sellingPrice: "10.000000",
        cost: null,
        attributes: null,
      },
    ],
  });
  return { ...product.variants[0]!, productId: product.id };
}

async function countRows(
  owner: Pool,
  sql: string,
  params: unknown[] = [],
): Promise<number> {
  return asOwnerWithSession(owner, SESSION_A, async (client) => {
    const result = await client.query<{ n: number }>(sql, params);
    return result.rows[0]?.n ?? 0;
  });
}

suite("INV-01 inventory", () => {
  let owner: Pool;

  beforeAll(() => {
    owner = createOwnerPool();
  });

  afterAll(async () => {
    await closePool();
    await owner.end();
  });

  beforeEach(async () => {
    await seedBaseline(owner);
  });

  it("records opening stock, current quantity, threshold and history", async () => {
    const variant = await seedVariant();
    const result = await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, {
        quantity: "12.5",
        reason: "Opening stock",
        reference: "OPEN-001",
        lowStockThreshold: "5",
      }),
    );

    expect(result.idempotentReplay).toBe(false);
    expect(result.balanceAfter).toBe("12.5");
    expect(result.movement.quantityBefore).toBe("0");
    expect(result.movement.quantityAfter).toBe("12.5");
    expect(result.movement.quantityDelta).toBe("12.5");
    expect(result.movement.reason).toBe("Opening stock");

    const stock = await getStockItem(SESSION_A, STORE_A, variant.id);
    expect(stock.quantity).toBe("12.5");
    expect(stock.lowStockThreshold).toBe("5");
    expect(stock.isLowStock).toBe(false);

    const list = await listStock(SESSION_A, {
      storeId: STORE_A,
      query: null,
      lowStockOnly: false,
      limit: 50,
      offset: 0,
    });
    expect(list.store).toEqual({ id: STORE_A, name: "Store A1" });
    expect(list.total).toBe(1);
    expect(list.items[0]?.variantId).toBe(variant.id);
    expect(list.items[0]?.quantity).toBe("12.5");

    const history = await listMovements(SESSION_A, {
      storeId: STORE_A,
      variantId: variant.id,
      limit: 50,
      offset: 0,
    });
    expect(history.total).toBe(1);
    expect(history.items[0]).toMatchObject({
      id: result.movement.id,
      quantityBefore: "0",
      quantityAfter: "12.5",
      reason: "Opening stock",
      reference: "OPEN-001",
    });
  });

  it("supports positive, negative and fractional adjustments", async () => {
    const variant = await seedVariant();

    await recordAdjustment(SESSION_A, adjustment(variant.id, { quantity: "1.5" }));
    await recordAdjustment(SESSION_A, adjustment(variant.id, { quantity: "2.25" }));
    const reduced = await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, {
        direction: "decrease",
        quantity: "0.75",
      }),
    );

    expect(reduced.balanceAfter).toBe("3");
    const stock = await getStockItem(SESSION_A, STORE_A, variant.id);
    expect(stock.quantity).toBe("3");

    const history = await listMovements(SESSION_A, {
      storeId: STORE_A,
      variantId: variant.id,
      limit: 50,
      offset: 0,
    });
    expect(history.total).toBe(3);
    expect(history.items.map((item) => item.quantityDelta)).toEqual(["-0.75", "2.25", "1.5"]);
  });

  it("rejects a decrease below zero and leaves no partial rows", async () => {
    const variant = await seedVariant();
    await recordAdjustment(SESSION_A, adjustment(variant.id, { quantity: "1" }));

    const before = {
      adjustments: await countRows(owner, "SELECT count(*)::int AS n FROM inventory_adjustments"),
      movements: await countRows(owner, "SELECT count(*)::int AS n FROM inventory_movements"),
      events: await countRows(
        owner,
        "SELECT count(*)::int AS n FROM outbox_events WHERE event_type = 'inventory.adjusted'",
      ),
    };

    await expect(
      recordAdjustment(
        SESSION_A,
        adjustment(variant.id, { direction: "decrease", quantity: "2" }),
      ),
    ).rejects.toBeInstanceOf(InventoryInsufficientStockError);

    expect(await countRows(owner, "SELECT count(*)::int AS n FROM inventory_adjustments")).toBe(
      before.adjustments,
    );
    expect(await countRows(owner, "SELECT count(*)::int AS n FROM inventory_movements")).toBe(
      before.movements,
    );
    expect(
      await countRows(
        owner,
        "SELECT count(*)::int AS n FROM outbox_events WHERE event_type = 'inventory.adjusted'",
      ),
    ).toBe(before.events);

    const stock = await getStockItem(SESSION_A, STORE_A, variant.id);
    expect(stock.quantity).toBe("1");
  });

  it("idempotently replays a retry and rejects a conflicting duplicate request", async () => {
    const variant = await seedVariant();
    const key = randomUUID();
    const first = await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, { quantity: "2.5", idempotencyKey: key }),
    );
    const retry = await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, { quantity: "2.5", idempotencyKey: key }),
    );

    expect(retry.idempotentReplay).toBe(true);
    expect(retry.movement.id).toBe(first.movement.id);
    expect(retry.balanceAfter).toBe("2.5");
    expect(
      await countRows(owner, "SELECT count(*)::int AS n FROM inventory_movements"),
    ).toBe(1);

    await expect(
      recordAdjustment(
        SESSION_A,
        adjustment(variant.id, { quantity: "3", idempotencyKey: key }),
      ),
    ).rejects.toBeInstanceOf(InventoryConflictError);

    const stock = await getStockItem(SESSION_A, STORE_A, variant.id);
    expect(stock.quantity).toBe("2.5");
    expect(
      await countRows(owner, "SELECT count(*)::int AS n FROM inventory_movements"),
    ).toBe(1);
  });

  it("filters low stock, searches by SKU/barcode and keeps archived variants in history", async () => {
    const variant = await seedVariant("Espresso beans", "ESP-250", "0123456789012");
    await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, { quantity: "2.25", lowStockThreshold: "2.25" }),
    );

    const low = await listStock(SESSION_A, {
      storeId: STORE_A,
      query: null,
      lowStockOnly: true,
      limit: 50,
      offset: 0,
    });
    expect(low.total).toBe(1);
    expect(low.items[0]?.isLowStock).toBe(true);

    const bySku = await listStock(SESSION_A, {
      storeId: STORE_A,
      query: "esp-250",
      lowStockOnly: false,
      limit: 50,
      offset: 0,
    });
    expect(bySku.total).toBe(1);

    const byBarcode = await listStock(SESSION_A, {
      storeId: STORE_A,
      query: "0123456789012",
      lowStockOnly: false,
      limit: 50,
      offset: 0,
    });
    expect(byBarcode.total).toBe(1);

    await archiveProduct(SESSION_A, variant.productId);
    const history = await listMovements(SESSION_A, {
      storeId: STORE_A,
      variantId: variant.id,
      limit: 50,
      offset: 0,
    });
    expect(history.total).toBe(1);
  });

  it("rejects cross-tenant stores and variants", async () => {
    const variantA = await seedVariant();
    const productB = await createProduct(SESSION_B, {
      name: "Tenant B product",
      description: null,
      variants: [
        {
          id: null,
          name: "B only",
          sku: "B-001",
          barcode: null,
          sellingPrice: "5.000000",
          cost: null,
          attributes: null,
        },
      ],
    });
    const variantB = productB.variants[0]!;

    await expect(
      listStock(SESSION_A, {
        storeId: STORE_B,
        query: null,
        lowStockOnly: false,
        limit: 50,
        offset: 0,
      }),
    ).rejects.toBeInstanceOf(InventoryStoreNotFoundError);

    await expect(
      recordAdjustment(
        SESSION_A,
        adjustment(variantA.id, { storeId: STORE_B }),
      ),
    ).rejects.toBeInstanceOf(InventoryStoreNotFoundError);

    await expect(
      recordAdjustment(
        SESSION_A,
        adjustment(variantB.id),
      ),
    ).rejects.toBeInstanceOf(InventoryVariantNotFoundError);

    await expect(
      getStockItem(SESSION_A, STORE_A, variantB.id),
    ).rejects.toBeInstanceOf(InventoryVariantNotFoundError);
  });

  it("rejects unknown variants, archived variants and cashier writes", async () => {
    const variant = await seedVariant();
    await expect(
      recordAdjustment(SESSION_A, adjustment(randomUUID())),
    ).rejects.toBeInstanceOf(InventoryVariantNotFoundError);

    await archiveProduct(SESSION_A, variant.productId);
    await expect(
      recordAdjustment(SESSION_A, adjustment(variant.id)),
    ).rejects.toBeInstanceOf(InventoryVariantNotFoundError);

    const cashierSession = await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: `cashier-${randomUUID()}@example.test`,
      sessionId: randomUUID(),
      userId: randomUUID(),
      role: "cashier",
    });
    const active = await seedVariant("Active", "ACTIVE-1", null);
    await expect(
      recordAdjustment(cashierSession, adjustment(active.id)),
    ).rejects.toBeInstanceOf(InventoryForbiddenError);
  });

  it("serializes concurrent adjustments without losing an update", async () => {
    const variant = await seedVariant();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        recordAdjustment(
          SESSION_A,
          adjustment(variant.id, {
            quantity: "1.5",
            idempotencyKey: randomUUID(),
            reason: `Concurrent ${index}`,
          }),
        ),
      ),
    );

    const stock = await getStockItem(SESSION_A, STORE_A, variant.id);
    expect(stock.quantity).toBe("9");
    expect(
      await countRows(owner, "SELECT count(*)::int AS n FROM inventory_movements"),
    ).toBe(6);
    expect(new Set(results.map((result) => result.movement.id)).size).toBe(6);
  });

  it("writes one versioned outbox event and advances the tenant cursor", async () => {
    const variant = await seedVariant();
    await recordAdjustment(
      SESSION_A,
      adjustment(variant.id, {
        quantity: "4.5",
        reason: "Cycle count",
        reference: "COUNT-1",
        note: "Counted twice",
      }),
    );

    const rows = await asOwnerWithSession(owner, SESSION_A, async (client) => {
      const events = await client.query<{
        event_type: string;
        aggregate_type: string;
        aggregate_id: string;
        payload: Record<string, unknown>;
      }>(
        "SELECT event_type, aggregate_type, aggregate_id, payload FROM outbox_events WHERE event_type = 'inventory.adjusted'",
      );
      const counter = await client.query<{ next_position: string }>(
        "SELECT next_position FROM sync_counters WHERE tenant_id = $1",
        [TENANT_A],
      );
      return { events: events.rows, counter: counter.rows[0]?.next_position };
    });

    expect(rows.events).toHaveLength(1);
    expect(rows.events[0]).toMatchObject({
      event_type: "inventory.adjusted",
      aggregate_type: "inventory",
      aggregate_id: variant.id,
    });
    expect(rows.events[0]?.payload).toMatchObject({
      v: 1,
      storeId: STORE_A,
      variantId: variant.id,
      quantityDelta: "4.5",
      quantityBefore: "0",
      quantityAfter: "4.5",
      reason: "Cycle count",
      reference: "COUNT-1",
      note: "Counted twice",
    });
    expect(Number(rows.counter)).toBeGreaterThanOrEqual(2);
  });

  it("lists stores for the authenticated tenant only", async () => {
    expect(await listInventoryStores(SESSION_A)).toEqual([{ id: STORE_A, name: "Store A1" }]);
    expect(await listInventoryStores(SESSION_B)).toEqual([{ id: STORE_B, name: "Store B1" }]);
  });

  it("validates decimal input and exact arithmetic", () => {
    expect(normalizeDecimal("001.5000")).toBe("1.5");
    expect(normalizeDecimal("0.000")).toBe("0");
    expect(normalizeDecimal("1e3")).toBeNull();
    expect(normalizeDecimal("-1")).toBeNull();
    expect(normalizeDecimal(1.5)).toBeNull();
    expect(addDecimals("1.25", "2.5")).toBe("3.75");
    expect(addDecimals("1", "-1")).toBe("0");
    expect(addDecimals("0.1", "0.2")).toBe("0.3");
  });
});
