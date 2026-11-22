import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { archiveProduct, createProduct, updateProduct } from "../../src/catalog/service";
import { validateProductWrite } from "../../src/catalog/validation";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { GET as getEventsRoute } from "../../src/app/api/sync/events/route";
import { getCatalogChanges } from "../../src/sync/service";
import {
  createOwnerPool,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  STORE_B,
  TENANT_A,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

async function createProductFixture(sessionId: string, name = "Events product") {
  const body = { name, description: null, variants: [variant()] };
  const validation = validateProductWrite(body, { variantIdsRequired: false });
  if (!validation.ok || !validation.value) {
    throw new Error(`invalid test input: ${JSON.stringify(validation.errors)}`);
  }
  return createProduct(sessionId, validation.value);
}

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



suite("SYNC-EVENTS unified event pull", () => {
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
    const res = await getEventsRoute(new Request("http://localhost/api/sync/events?cursor=0&limit=10"));
    expect(res.status).toBe(401);
  });

  it("rejects malformed credentials", async () => {
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: "Bearer not-a-token" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("rejects invalid cursor", async () => {
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=abc&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("rejects invalid limit", async () => {
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=0", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns empty page when no events exist", async () => {
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events).toEqual([]);
    expect(body.hasMore).toBe(false);
    expect(body.cursor).toBe("0");
    expect(body.storeId).toBe(STORE_A);
  });

  it("returns product events after a catalog change", async () => {
    await createProductFixture(SESSION_A);
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events.length).toBeGreaterThan(0);
    expect(body.events[0].aggregateType).toBe("product");
    expect(body.events[0].position).toMatch(/^\d+$/);
  });

  it("returns events in ascending position order", async () => {
    await createProductFixture(SESSION_A, "P1");
    await createProductFixture(SESSION_A, "P2");
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    const body = await res.json();
    const positions = body.events.map((e: { position: string }) => e.position);
    for (let i = 1; i < positions.length; i++) {
      expect(BigInt(positions[i]) > BigInt(positions[i - 1])).toBe(true);
    }
  });

  it("paginates with hasMore", async () => {
    await createProductFixture(SESSION_A, "A");
    await createProductFixture(SESSION_A, "B");
    await createProductFixture(SESSION_A, "C");
    const res = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=2", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    const body = await res.json();
    expect(body.events.length).toBe(2);
    expect(body.hasMore).toBe(true);
    // Next page
    const res2 = await getEventsRoute(
      new Request(`http://localhost/api/sync/events?cursor=${body.cursor}&limit=2`, {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    const body2 = await res2.json();
    expect(body2.events.length).toBeGreaterThan(0);
  });

  it("repeated request returns same events", async () => {
    await createProductFixture(SESSION_A);
    const res1 = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    const body1 = await res1.json();
    const res2 = await getEventsRoute(
      new Request("http://localhost/api/sync/events?cursor=0&limit=10", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    const body2 = await res2.json();
    expect(body1.events.length).toBe(body2.events.length);
  });
});

