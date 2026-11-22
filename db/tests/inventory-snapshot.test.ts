import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { recordAdjustment } from "../../src/inventory/service";
import { GET as getSnapshotRoute } from "../../src/app/api/sync/inventory/snapshot/route";
import {
  createOwnerPool,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  STORE_A,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

function variant(overrides: Partial<{ name: string; sku: string; sellingPrice: string }> = {}) {
  return {
    name: "Regular",
    sku: `SKU-${randomUUID()}`,
    barcode: null,
    sellingPrice: "10.00",
    cost: null,
    attributes: null,
    ...overrides,
  };
}

suite("SYNC inventory snapshot", () => {
  let owner: Pool;
  let tokenA = "";

  beforeAll(() => {
    owner = createOwnerPool();
  });

  afterAll(async () => {
    await closePool();
    await owner.end();
  });

  beforeEach(async () => {
    await seedBaseline(owner);
    const enrolled = await enrollDevice(SESSION_A, { name: "Terminal A", storeId: STORE_A });
    tokenA = enrolled.token;
  });

  it("rejects missing credentials", async () => {
    const res = await getSnapshotRoute(new Request("http://localhost/api/sync/inventory/snapshot"));
    expect(res.status).toBe(401);
  });

  it("rejects malformed credentials", async () => {
    const res = await getSnapshotRoute(
      new Request("http://localhost/api/sync/inventory/snapshot", {
        headers: { authorization: "Bearer not-a-token" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns empty balances for a fresh store", async () => {
    const res = await getSnapshotRoute(
      new Request("http://localhost/api/sync/inventory/snapshot", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.schemaVersion).toBe(1);
    expect(typeof body.snapshotId).toBe("string");
    expect(body.storeId).toBe(STORE_A);
    expect(body.cursorWatermark).toMatch(/^\d+$/);
    expect(Array.isArray(body.balances)).toBe(true);
    expect(body.balances.length).toBe(0);
  });

  it("returns balances after an adjustment", async () => {
    const { createProduct } = await import("../../src/catalog/service");
    const { validateProductWrite } = await import("../../src/catalog/validation");
    const body = { name: "Snap product", description: null, variants: [variant()] };
    const validation = validateProductWrite(body, { variantIdsRequired: false });
    if (!validation.ok || !validation.value) throw new Error("bad input");
    const product = await createProduct(SESSION_A, validation.value);
    const variantId = product.variants[0].id;

    await recordAdjustment(SESSION_A, {
      storeId: STORE_A,
      variantId,
      direction: "increase",
      quantity: "5",
      reason: "restock",
      reference: "SNAP-1",
      note: null,
      idempotencyKey: randomUUID(),
      lowStockThreshold: null,
    });

    const res = await getSnapshotRoute(
      new Request("http://localhost/api/sync/inventory/snapshot", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(200);
    const snap = await res.json();
    expect(snap.balances.length).toBe(1);
    expect(snap.balances[0].variantId).toBe(variantId);
    expect(snap.balances[0].quantity).toBe("5");
    expect(snap.cursorWatermark).toMatch(/^\d+$/);
  });
});