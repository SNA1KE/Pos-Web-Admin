import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";

import { recordAdjustment } from "../../src/inventory/service";
import { GET as getSnapshotRoute } from "../../src/app/api/sync/inventory/snapshot/route";
import {
  asOwnerWithSession,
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

  it("never returns stock that disagrees with the events up to its watermark, while stock changes", async () => {
    const { createProduct } = await import("../../src/catalog/service");
    const { validateProductWrite } = await import("../../src/catalog/validation");
    const validation = validateProductWrite(
      { name: "Busy product", description: null, variants: [variant()] },
      { variantIdsRequired: false },
    );
    if (!validation.ok || !validation.value) throw new Error("bad input");
    const variantId = (await createProduct(SESSION_A, validation.value)).variants[0].id;

    const adjust = () =>
      recordAdjustment(SESSION_A, {
        storeId: STORE_A,
        variantId,
        direction: "increase",
        quantity: "1",
        reason: "restock",
        reference: null,
        note: null,
        idempotencyKey: randomUUID(),
        lowStockThreshold: null,
      });
    const snapshot = async () => {
      const res = await getSnapshotRoute(
        new Request("http://localhost/api/sync/inventory/snapshot", {
          headers: { authorization: `Bearer ${tokenA}` },
        }),
      );
      return (await res.json()) as {
        cursorWatermark: string;
        balances: Array<{ variantId: string; quantity: string }>;
      };
    };

    const work: Array<Promise<unknown>> = [];
    for (let i = 0; i < 12; i += 1) work.push(adjust(), snapshot());
    const snaps = (await Promise.all(work)).filter(
      (value): value is Awaited<ReturnType<typeof snapshot>> =>
        typeof value === "object" && value !== null && "cursorWatermark" in value,
    );

    const events = await asOwnerWithSession(owner, SESSION_A, (client) => client.query<{ position: string; quantity: string }>(
      `SELECT sync_position::text AS position, payload->>'resultingBalance' AS quantity
         FROM outbox_events
        WHERE event_type = 'inventory.balance_changed' AND aggregate_id = $1
        ORDER BY sync_position`,
      [variantId],
    ));
    expect(events.rows).toHaveLength(12);
    for (const snap of snaps) {
      const included = events.rows.filter((e) => BigInt(e.position) <= BigInt(snap.cursorWatermark));
      const expected = included.length ? Number(included[included.length - 1].quantity) : null;
      const actual = snap.balances.find((b) => b.variantId === variantId);
      expect(actual ? Number(actual.quantity) : null).toBe(expected);
    }
  });
});