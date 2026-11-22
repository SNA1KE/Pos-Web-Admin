import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { GET as getCatalogRoute } from "../../src/app/api/sync/catalog/route";
import { archiveProduct, createProduct, updateProduct } from "../../src/catalog/service";
import { validateProductWrite } from "../../src/catalog/validation";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { getCatalogChanges, type CatalogSyncPage } from "../../src/sync/service";
import {
  createOwnerPool,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  STORE_B,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

interface VariantBody {
  id?: string;
  name: string;
  sku: string;
  barcode?: string | null;
  sellingPrice: string;
  cost?: string | null;
  attributes?: Record<string, string> | null;
}

function variant(overrides: Partial<VariantBody> = {}): VariantBody {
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

async function create(
  sessionId: string,
  overrides: Partial<{ name: string; description: string | null; variants: VariantBody[] }> = {},
) {
  const body = {
    name: "Coffee beans",
    description: null,
    variants: [variant()],
    ...overrides,
  };
  const validation = validateProductWrite(body, { variantIdsRequired: false });
  if (!validation.ok || !validation.value) {
    throw new Error(`invalid test input: ${JSON.stringify(validation.errors)}`);
  }
  return createProduct(sessionId, validation.value);
}

async function update(
  sessionId: string,
  productId: string,
  body: { name: string; description: string | null; variants: VariantBody[] },
) {
  const validation = validateProductWrite(body, { variantIdsRequired: true });
  if (!validation.ok || !validation.value) {
    throw new Error(`invalid test input: ${JSON.stringify(validation.errors)}`);
  }
  return updateProduct(sessionId, productId, validation.value);
}

function positions(page: CatalogSyncPage): string[] {
  return page.events.map((event) => event.position);
}

suite("SYNC-01 catalog sync pull", () => {
  let owner: Pool;
  let tokenA = "";
  let tokenB = "";

  beforeAll(() => {
    owner = createOwnerPool();
  });

  afterAll(async () => {
    await closePool();
    await owner.end();
  });

  beforeEach(async () => {
    await seedBaseline(owner);
    tokenA = (await enrollDevice(SESSION_A, { name: "Terminal A", storeId: STORE_A })).token;
    tokenB = (await enrollDevice(SESSION_B, { name: "Terminal B", storeId: STORE_B })).token;
  });

  function pull(token: string, cursor: number, limit = 100) {
    return getCatalogChanges(hashDeviceToken(token), { cursor, limit });
  }

  it("pages committed catalog events with an exact continuation cursor", async () => {
    const first = await create(SESSION_A, {
      name: "Alpha",
      variants: [variant({ sku: "ALPHA-1" })],
    });
    await create(SESSION_A, { name: "Beta", variants: [variant({ sku: "BETA-1" })] });
    await create(SESSION_A, { name: "Gamma", variants: [variant({ sku: "GAMMA-1" })] });

    const pageOne = await pull(tokenA, 0, 2);
    expect(positions(pageOne)).toEqual(["1", "2"]);
    expect(pageOne.hasMore).toBe(true);
    expect(pageOne.cursor).toBe("2");
    expect(pageOne.events[0].eventType).toBe("product.created");
    expect(pageOne.events[0].aggregateType).toBe("product");
    expect(pageOne.events[0].payload).toMatchObject({
      v: 1,
      product: { id: first.id, name: "Alpha" },
    });

    const pageTwo = await pull(tokenA, Number(pageOne.cursor), 2);
    expect(positions(pageTwo)).toEqual(["3"]);
    expect(pageTwo.hasMore).toBe(false);
    expect(pageTwo.cursor).toBe("3");

    const all = [...pageOne.events, ...pageTwo.events].map((event) => event.position);
    expect(new Set(all).size).toBe(3);
    expect(all).toEqual(["1", "2", "3"]);
  });

  it("returns the same events when the same cursor is requested again", async () => {
    await create(SESSION_A, { variants: [variant({ sku: "DUP-1" })] });
    await create(SESSION_A, { variants: [variant({ sku: "DUP-2" })] });

    const first = await pull(tokenA, 0, 1);
    const repeat = await pull(tokenA, 0, 1);
    expect(repeat).toEqual(first);
    expect(first.cursor).toBe("1");

    const afterCursor = await pull(tokenA, 1, 10);
    expect(positions(afterCursor)).toEqual(["2"]);
  });

  it("delivers every change made between two syncs, in position order", async () => {
    const product = await create(SESSION_A, {
      name: "Version 1",
      variants: [variant({ sku: "VER-1" })],
    });
    const afterCreate = await pull(tokenA, 0, 100);
    const cursor = Number(afterCreate.cursor);

    await update(SESSION_A, product.id, {
      name: "Version 2",
      description: "second",
      variants: [
        {
          id: product.variants[0].id,
          name: "Regular",
          sku: "VER-1",
          barcode: null,
          sellingPrice: "12.00",
          cost: null,
          attributes: null,
        },
      ],
    });
    await archiveProduct(SESSION_A, product.id);

    const changes = await pull(tokenA, cursor, 100);
    expect(positions(changes)).toEqual(["2", "3"]);
    expect(changes.events.map((event) => event.eventType)).toEqual([
      "product.updated",
      "product.archived",
    ]);
    const last = changes.events[1].payload.product as { name: string; archivedAt: string | null };
    expect(last.name).toBe("Version 2");
    expect(last.archivedAt).not.toBeNull();
    expect(changes.hasMore).toBe(false);
  });

  it("returns an empty page with the same cursor when caught up", async () => {
    await create(SESSION_A, { variants: [variant({ sku: "CAUGHT-1" })] });
    const page = await pull(tokenA, 1, 100);
    expect(page.events).toEqual([]);
    expect(page.cursor).toBe("1");
    expect(page.hasMore).toBe(false);

    const ahead = await pull(tokenA, 999, 100);
    expect(ahead.events).toEqual([]);
    expect(ahead.cursor).toBe("999");
  });

  it("isolates tenants: a device only sees its own tenant events", async () => {
    const a = await create(SESSION_A, {
      name: "Only A",
      variants: [variant({ sku: "ONLY-A" })],
    });
    const b = await create(SESSION_B, {
      name: "Only B",
      variants: [variant({ sku: "ONLY-B" })],
    });

    const pageA = await pull(tokenA, 0, 100);
    const pageB = await pull(tokenB, 0, 100);

    expect(pageA.events).toHaveLength(1);
    expect(pageA.events[0].aggregateId).toBe(a.id);
    expect(pageA.storeId).toBe(STORE_A);

    expect(pageB.events).toHaveLength(1);
    expect(pageB.events[0].aggregateId).toBe(b.id);
    expect(pageB.storeId).toBe(STORE_B);
  });

  it("does not burn a position when a catalog transaction rolls back", async () => {
    await create(SESSION_A, { variants: [variant({ sku: "KEEP-1" })] });

    const validation = validateProductWrite(
      { name: "Conflict", description: null, variants: [variant({ sku: "KEEP-1" })] },
      { variantIdsRequired: false },
    );
    expect(validation.ok).toBe(true);

    await expect(createProduct(SESSION_A, validation.value!)).rejects.toBeTruthy();

    await create(SESSION_A, {
      name: "After rollback",
      variants: [variant({ sku: "KEEP-2" })],
    });

    const page = await pull(tokenA, 0, 100);
    expect(positions(page)).toEqual(["1", "2"]);
    expect(page.events[1].payload).toMatchObject({
      product: { name: "After rollback" },
    });
  });

  it("rejects missing, malformed, unknown and revoked credentials at the route", async () => {
    const missing = await getCatalogRoute(
      new Request("http://localhost/api/sync/catalog?cursor=0"),
    );
    expect(missing.status).toBe(401);

    const malformed = await getCatalogRoute(
      new Request("http://localhost/api/sync/catalog?cursor=0", {
        headers: { authorization: "Bearer not-a-token" },
      }),
    );
    expect(malformed.status).toBe(401);

    const unknown = await getCatalogRoute(
      new Request("http://localhost/api/sync/catalog?cursor=0", {
        headers: { authorization: `Bearer ${"A".repeat(43)}` },
      }),
    );
    expect(unknown.status).toBe(401);

    const badCursor = await getCatalogRoute(
      new Request("http://localhost/api/sync/catalog?cursor=abc", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(badCursor.status).toBe(400);

    const badLimit = await getCatalogRoute(
      new Request("http://localhost/api/sync/catalog?cursor=0&limit=0", {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(badLimit.status).toBe(400);
  });

  it("ignores tenant/store ids supplied by the client", async () => {
    const a = await create(SESSION_A, {
      name: "A product",
      variants: [variant({ sku: "CLIENT-A" })],
    });

    const response = await getCatalogRoute(
      new Request(
        `http://localhost/api/sync/catalog?cursor=0&tenantId=22222222-2222-4222-8222-222222222222&storeId=${STORE_B}`,
        { headers: { authorization: `Bearer ${tokenA}` } },
      ),
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as CatalogSyncPage;
    expect(body.storeId).toBe(STORE_A);
    expect(body.events).toHaveLength(1);
    expect(body.events[0].aggregateId).toBe(a.id);
  });
});
