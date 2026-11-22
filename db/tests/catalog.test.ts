import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  archiveProduct,
  CatalogConflictError,
  CatalogForbiddenError,
  createProduct,
  getProduct,
  isCatalogWriter,
  listProducts,
  ProductNotFoundError,
  updateProduct,
} from "../../src/catalog/service";
import { normalizeMoney, normalizeSku, validateProductWrite } from "../../src/catalog/validation";
import { closePool, SessionInvalidError, withSession } from "../../src/db/client";
import { productVariants, products, syncCounters } from "../../src/db/schema";
import {
  asOwnerWithSession,
  createOwnerPool,
  createSessionFor,
  expectPgError,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  TENANT_A,
  TENANT_B,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

const CASHIER_USER = "99999999-9999-4999-8999-999999999999";
const CASHIER_SESSION = "88888888-8888-4888-8888-888888888888";
const REVOKED_USER = "77777777-7777-4777-8777-777777777777";
const REVOKED_SESSION = "66666666-6666-4666-8666-666666666666";
const UNKNOWN_SESSION = "00000000-0000-4000-8000-000000000000";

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
    sku: "SKU-1",
    barcode: null,
    sellingPrice: "10.00",
    cost: null,
    attributes: null,
    ...overrides,
  };
}

function productBody(overrides: Partial<{ name: string; description: string | null; variants: VariantBody[] }> = {}) {
  return {
    name: "Coffee beans",
    description: null,
    variants: [variant()],
    ...overrides,
  };
}

async function create(sessionId: string, body: ReturnType<typeof productBody>) {
  const validation = validateProductWrite(body, { variantIdsRequired: false });
  if (!validation.ok || !validation.value) {
    throw new Error(`invalid test input: ${JSON.stringify(validation.errors)}`);
  }
  return createProduct(sessionId, validation.value);
}

async function update(
  sessionId: string,
  productId: string,
  body: ReturnType<typeof productBody>,
) {
  const validation = validateProductWrite(body, { variantIdsRequired: true });
  if (!validation.ok || !validation.value) {
    throw new Error(`invalid test input: ${JSON.stringify(validation.errors)}`);
  }
  return updateProduct(sessionId, productId, validation.value);
}

interface EventRow {
  position: number;
  eventType: string;
  payload: Record<string, unknown>;
}

/** Reads tenant A/B rows through the same app-role + RLS path production uses. */
async function readState(sessionId: string) {
  return withSession(sessionId, async (db) => {
    const productCount = await db.select({ n: sql<number>`count(*)::int` }).from(products);
    const variantCount = await db.select({ n: sql<number>`count(*)::int` }).from(productVariants);
    const counters = await db.select().from(syncCounters);
    const eventRows = await db.execute(
      sql`select sync_position, event_type, payload from outbox_events order by sync_position`,
    );

    const items = (
      eventRows.rows as Array<{ sync_position: string | number; event_type: string; payload: unknown }>
    ).map<EventRow>((row) => ({
      position: Number(row.sync_position),
      eventType: row.event_type,
      payload: row.payload as Record<string, unknown>,
    }));

    return {
      products: productCount[0]?.n ?? 0,
      variants: variantCount[0]?.n ?? 0,
      counter: counters[0]?.nextPosition ?? 0,
      events: items,
    };
  });
}

async function events(sessionId: string): Promise<EventRow[]> {
  return (await readState(sessionId)).events;
}

const listQuery = {
  query: null,
  status: "active" as const,
  limit: 50,
  offset: 0,
};

suite("CAT-01 — product catalog", () => {
  let owner: Pool;
  let cashierSession = CASHIER_SESSION;

  beforeAll(() => {
    owner = createOwnerPool();
    // The app pool is opened lazily by withSession via DATABASE_URL (setup.ts points it
    // at TEST_DATABASE_URL), so every assertion below goes through the real RLS path.
  });

  afterAll(async () => {
    await closePool();
    await owner.end();
  });

  beforeEach(async () => {
    await seedBaseline(owner);
    cashierSession = await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: `cashier-${randomUUID()}@example.test`,
      sessionId: CASHIER_SESSION,
      userId: CASHIER_USER,
      role: "cashier",
    });
    await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: `revoked-${randomUUID()}@example.test`,
      sessionId: REVOKED_SESSION,
      userId: REVOKED_USER,
      role: "owner",
      revoked: true,
    });
  });

  describe("validation and normalization", () => {
    it("canonicalizes SKUs and keeps money exact without assuming 2 decimals", () => {
      expect(normalizeSku("  bean-1 ")).toBe("BEAN-1");
      expect(normalizeMoney("12.5")).toBe("12.500000");
      expect(normalizeMoney("0")).toBe("0.000000");
      expect(normalizeMoney("00012.500")).toBe("12.500000");
      expect(normalizeMoney("1234567890123.123456")).toBe("1234567890123.123456");
    });

    it("rejects floats, negatives, exponent notation and excess precision", () => {
      expect(normalizeMoney(12.5)).toBeNull();
      expect(normalizeMoney("-1")).toBeNull();
      expect(normalizeMoney("1e3")).toBeNull();
      expect(normalizeMoney("1.2345678")).toBeNull();
      expect(normalizeMoney("12345678901234")).toBeNull();
      expect(normalizeMoney("")).toBeNull();
    });

    it("reports duplicate SKUs case-insensitively within one payload", () => {
      const result = validateProductWrite(
        productBody({
          variants: [variant({ sku: "abc" }), variant({ name: "Second", sku: "ABC" })],
        }),
        { variantIdsRequired: false },
      );
      expect(result.ok).toBe(false);
      expect(result.errors?.["variants.1.sku"]).toMatch(/twice/i);
    });

    it("requires at least one variant and rejects client-chosen ids on create", () => {
      expect(validateProductWrite(productBody({ variants: [] }), { variantIdsRequired: false }).ok).toBe(
        false,
      );
      const withId = validateProductWrite(
        productBody({ variants: [variant({ id: randomUUID() })] }),
        { variantIdsRequired: false },
      );
      expect(withId.ok).toBe(false);
      expect(withId.errors?.["variants.0.id"]).toBeTruthy();
    });
  });

  describe("create and read", () => {
    it("creates a product with variants and writes one outbox event atomically", async () => {
      const created = await create(
        SESSION_A,
        productBody({
          name: "  Espresso Beans  ",
          description: "  Dark roast  ",
          variants: [
            variant({
              name: "250 g",
              sku: " bean-1 ",
              barcode: "4006381333931",
              sellingPrice: "12.5",
              cost: "7",
              attributes: { size: "250g" },
            }),
            variant({ name: "1 kg", sku: "BEAN-2", sellingPrice: "45.000000" }),
          ],
        }),
      );

      expect(created.name).toBe("Espresso Beans");
      expect(created.description).toBe("Dark roast");
      expect(created.archivedAt).toBeNull();
      expect(created.variants).toHaveLength(2);

      const first = created.variants.find((entry) => entry.sku === "BEAN-1");
      expect(first).toBeDefined();
      expect(first?.barcode).toBe("4006381333931");
      expect(first?.sellingPrice).toBe("12.500000");
      expect(first?.cost).toBe("7.000000");
      expect(first?.attributes).toEqual({ size: "250g" });

      const fetched = await getProduct(SESSION_A, created.id);
      expect(fetched).toEqual(created);

      const state = await readState(SESSION_A);
      expect(state.counter).toBe(1);
      expect(state.events).toHaveLength(1);
      expect(state.events[0].eventType).toBe("product.created");
      expect(state.events[0].position).toBe(1);
      const payload = state.events[0].payload as { v: number; product: { id: string } };
      expect(payload.v).toBe(1);
      expect(payload.product.id).toBe(created.id);
    });

    it("rejects a duplicate SKU in the same tenant with a field-mapped conflict", async () => {
      await create(SESSION_A, productBody({ variants: [variant({ sku: "DUP-1" })] }));

      await expect(
        create(SESSION_A, productBody({ name: "Other", variants: [variant({ sku: "dup-1" })] })),
      ).rejects.toBeInstanceOf(CatalogConflictError);
    });

    it("rejects a duplicate barcode in the same tenant", async () => {
      await create(
        SESSION_A,
        productBody({ variants: [variant({ sku: "BAR-1", barcode: "0123456789012" })] }),
      );

      await expect(
        create(
          SESSION_A,
          productBody({
            name: "Other",
            variants: [variant({ sku: "BAR-2", barcode: "0123456789012" })],
          }),
        ),
      ).rejects.toBeInstanceOf(CatalogConflictError);
    });

    it("frees a removed variant's SKU while an archived product keeps its variants reserved", async () => {
      const created = await create(
        SESSION_A,
        productBody({
          variants: [variant({ name: "Small", sku: "REUSE-1" }), variant({ name: "Large", sku: "REUSE-2" })],
        }),
      );
      const small = created.variants.find((entry) => entry.sku === "REUSE-1");
      expect(small).toBeDefined();

      // Omitting the Large variant archives that variant, so its SKU is free.
      await update(SESSION_A, created.id, {
        name: created.name,
        description: null,
        variants: [{ id: small?.id, name: "Small", sku: "REUSE-1", sellingPrice: "10.00" }],
      });

      const replacement = await create(
        SESSION_A,
        productBody({ name: "Replacement product", variants: [variant({ sku: "REUSE-2" })] }),
      );
      expect(replacement.id).toBeTruthy();

      // Archiving a product leaves its variants as active rows, so its SKUs stay
      // reserved: restoring the product must not be able to collide with a new row.
      await archiveProduct(SESSION_A, replacement.id);
      await expect(
        create(SESSION_A, productBody({ name: "Another", variants: [variant({ sku: "REUSE-2" })] })),
      ).rejects.toBeInstanceOf(CatalogConflictError);
    });
  });

  describe("list and search", () => {
    it("searches by name, SKU and barcode, and treats % literally", async () => {
      await create(
        SESSION_A,
        productBody({
          name: "Espresso Beans",
          variants: [variant({ sku: "BEAN-1", barcode: "4006381333931" })],
        }),
      );
      await create(
        SESSION_A,
        productBody({
          name: "Discount 100% off",
          variants: [variant({ name: "Promo", sku: "PROMO-1" })],
        }),
      );

      expect((await listProducts(SESSION_A, { ...listQuery, query: "espresso" })).total).toBe(1);
      expect((await listProducts(SESSION_A, { ...listQuery, query: "bean-1" })).total).toBe(1);
      expect((await listProducts(SESSION_A, { ...listQuery, query: "4006381333931" })).total).toBe(1);
      expect((await listProducts(SESSION_A, { ...listQuery, query: "missing" })).total).toBe(0);

      const percent = await listProducts(SESSION_A, { ...listQuery, query: "%" });
      expect(percent.total).toBe(1);
      expect(percent.items[0].name).toBe("Discount 100% off");
    });

    it("paginates with a stable total", async () => {
      for (const sku of ["P-1", "P-2", "P-3"]) {
        await create(SESSION_A, productBody({ name: `Product ${sku}`, variants: [variant({ sku })] }));
      }

      const first = await listProducts(SESSION_A, { ...listQuery, limit: 2, offset: 0 });
      expect(first.total).toBe(3);
      expect(first.items).toHaveLength(2);

      const second = await listProducts(SESSION_A, { ...listQuery, limit: 2, offset: 2 });
      expect(second.total).toBe(3);
      expect(second.items).toHaveLength(1);
    });
  });

  describe("update", () => {
    it("updates fields, adds a variant and archives an omitted one without deleting it", async () => {
      const created = await create(
        SESSION_A,
        productBody({
          variants: [variant({ name: "Small", sku: "TEE-S" }), variant({ name: "Large", sku: "TEE-L" })],
        }),
      );
      const small = created.variants.find((entry) => entry.sku === "TEE-S");
      const large = created.variants.find((entry) => entry.sku === "TEE-L");
      expect(small && large).toBeTruthy();

      const updated = await update(SESSION_A, created.id, {
        name: "T-Shirt",
        description: "Cotton",
        variants: [
          { id: small?.id, name: "Small (updated)", sku: "TEE-S", sellingPrice: "19.99" },
          { name: "Medium", sku: "TEE-M", sellingPrice: "21.00" },
        ],
      });

      expect(updated.name).toBe("T-Shirt");
      expect(updated.description).toBe("Cotton");

      const active = updated.variants.filter((entry) => entry.archivedAt === null);
      expect(active.map((entry) => entry.sku).sort()).toEqual(["TEE-M", "TEE-S"]);

      // The omitted variant is archived in place, not deleted.
      const archived = updated.variants.find((entry) => entry.sku === "TEE-L");
      expect(archived?.archivedAt).not.toBeNull();

      const state = await readState(SESSION_A);
      expect(state.variants).toBe(3);
      expect(state.events.map((event) => event.eventType)).toEqual([
        "product.created",
        "product.updated",
      ]);
      const payload = state.events[1].payload as { product: { name: string } };
      expect(payload.product.name).toBe("T-Shirt");
    });

    it("frees an archived variant's SKU for a replacement in the same update", async () => {
      const created = await create(
        SESSION_A,
        productBody({
          variants: [variant({ name: "Small", sku: "SWAP-1" }), variant({ name: "Large", sku: "SWAP-2" })],
        }),
      );
      const small = created.variants.find((entry) => entry.sku === "SWAP-1");

      const updated = await update(SESSION_A, created.id, {
        name: created.name,
        description: null,
        variants: [
          { id: small?.id, name: "Small", sku: "SWAP-1", sellingPrice: "10.00" },
          { name: "Replacement", sku: "SWAP-2", sellingPrice: "11.00" },
        ],
      });

      const active = updated.variants.filter((entry) => entry.archivedAt === null);
      expect(active.map((entry) => entry.sku).sort()).toEqual(["SWAP-1", "SWAP-2"]);
      expect(updated.variants).toHaveLength(3);
    });

    it("refuses a variant id that does not belong to the product", async () => {
      const first = await create(SESSION_A, productBody({ variants: [variant({ sku: "OWN-1" })] }));
      const second = await create(
        SESSION_A,
        productBody({ name: "Second", variants: [variant({ sku: "OWN-2" })] }),
      );

      await expect(
        update(SESSION_A, first.id, {
          name: first.name,
          description: null,
          variants: [
            { id: second.variants[0].id, name: "Hijack", sku: "OWN-1", sellingPrice: "1.00" },
          ],
        }),
      ).rejects.toBeInstanceOf(ProductNotFoundError);
    });
  });

  describe("archive", () => {
    it("archives idempotently, hides from the active list and keeps history", async () => {
      const created = await create(SESSION_A, productBody({ variants: [variant({ sku: "ARCH-1" })] }));

      const archived = await archiveProduct(SESSION_A, created.id);
      expect(archived.archivedAt).not.toBeNull();

      const again = await archiveProduct(SESSION_A, created.id);
      expect(again.archivedAt).toBe(archived.archivedAt);

      const active = await listProducts(SESSION_A, listQuery);
      expect(active.items.map((item) => item.id)).not.toContain(created.id);

      const archivedList = await listProducts(SESSION_A, { ...listQuery, status: "archived" });
      expect(archivedList.items.map((item) => item.id)).toContain(created.id);

      const state = await readState(SESSION_A);
      expect(state.products).toBe(1);
      expect(state.variants).toBe(1);
      expect(state.counter).toBe(2);
      expect(state.events.map((event) => event.eventType)).toEqual([
        "product.created",
        "product.archived",
      ]);
    });
  });

  describe("tenant isolation", () => {
    it("does not expose, update or archive another tenant's product", async () => {
      const created = await create(SESSION_A, productBody({ variants: [variant({ sku: "TEN-1" })] }));

      await expect(getProduct(SESSION_B, created.id)).rejects.toBeInstanceOf(ProductNotFoundError);
      await expect(
        update(SESSION_B, created.id, {
          name: "Hijacked",
          description: null,
          variants: [variant({ sku: "TEN-1" })],
        }),
      ).rejects.toBeInstanceOf(ProductNotFoundError);
      await expect(archiveProduct(SESSION_B, created.id)).rejects.toBeInstanceOf(ProductNotFoundError);

      expect((await listProducts(SESSION_B, listQuery)).total).toBe(0);
      expect(await events(SESSION_B)).toEqual([]);
    });

    it("allows the same SKU in a different tenant and keeps outbox streams separate", async () => {
      const a = await create(SESSION_A, productBody({ variants: [variant({ sku: "SHARED-1" })] }));
      const b = await create(SESSION_B, productBody({ variants: [variant({ sku: "SHARED-1" })] }));

      expect(a.id).not.toBe(b.id);
      expect((await events(SESSION_A)).map((event) => event.position)).toEqual([1]);
      expect((await events(SESSION_B)).map((event) => event.position)).toEqual([1]);
      expect((await readState(SESSION_A)).counter).toBe(1);
      expect((await readState(SESSION_B)).counter).toBe(1);
    });

    it("rejects a cross-tenant link at the database level (composite FK)", async () => {
      const created = await create(SESSION_A, productBody({ variants: [variant({ sku: "FK-1" })] }));

      await expectPgError(
        () =>
          asOwnerWithSession(owner, SESSION_B, (client) =>
            client.query(
              `INSERT INTO product_variants (tenant_id, product_id, name, sku, selling_price)
               VALUES ($1, $2, $3, $4, $5)`,
              [TENANT_B, created.id, "Cross tenant", "CROSS-1", "1.00"],
            ),
          ),
        "23503",
      );
    });
  });

  describe("authentication and authorization", () => {
    it("rejects an unknown or revoked session before touching catalog data", async () => {
      await expect(
        create(UNKNOWN_SESSION, productBody({ variants: [variant({ sku: "UNAUTH-1" })] })),
      ).rejects.toBeInstanceOf(SessionInvalidError);

      await expect(
        create(REVOKED_SESSION, productBody({ variants: [variant({ sku: "UNAUTH-2" })] })),
      ).rejects.toBeInstanceOf(SessionInvalidError);

      expect((await readState(SESSION_A)).events).toEqual([]);
    });

    it("lets a cashier read but not mutate the catalog", async () => {
      const created = await create(SESSION_A, productBody({ variants: [variant({ sku: "ROLE-1" })] }));

      const list = await listProducts(cashierSession, listQuery);
      expect(list.items.map((item) => item.id)).toContain(created.id);

      await expect(
        create(cashierSession, productBody({ name: "Nope", variants: [variant({ sku: "ROLE-2" })] })),
      ).rejects.toBeInstanceOf(CatalogForbiddenError);
      await expect(
        update(cashierSession, created.id, {
          name: "Nope",
          description: null,
          variants: [variant({ sku: "ROLE-1" })],
        }),
      ).rejects.toBeInstanceOf(CatalogForbiddenError);
      await expect(archiveProduct(cashierSession, created.id)).rejects.toBeInstanceOf(
        CatalogForbiddenError,
      );

      expect(isCatalogWriter("owner")).toBe(true);
      expect(isCatalogWriter("manager")).toBe(true);
      expect(isCatalogWriter("cashier")).toBe(false);

      // The forbidden calls rolled back without changing the catalog.
      const state = await readState(SESSION_A);
      expect(state.products).toBe(1);
      expect(state.events).toHaveLength(1);
      expect(state.counter).toBe(1);
    });
  });

  describe("transactions and outbox atomicity", () => {
    it("rolls back the product, variants and outbox event when a later variant conflicts", async () => {
      await create(SESSION_A, productBody({ variants: [variant({ sku: "TAKEN-1" })] }));
      const before = await readState(SESSION_A);

      await expect(
        create(
          SESSION_A,
          productBody({
            name: "Broken product",
            variants: [variant({ sku: "FRESH-1" }), variant({ name: "Clash", sku: "TAKEN-1" })],
          }),
        ),
      ).rejects.toBeInstanceOf(CatalogConflictError);

      const after = await readState(SESSION_A);
      expect(after).toEqual(before);
      expect(after.products).toBe(1);
      expect(after.variants).toBe(1);
      expect(after.counter).toBe(1);
    });

    it("rolls back an update and its event when a variant conflicts", async () => {
      const first = await create(SESSION_A, productBody({ variants: [variant({ sku: "KEEP-1" })] }));
      await create(SESSION_A, productBody({ name: "Other", variants: [variant({ sku: "KEEP-2" })] }));
      const before = await readState(SESSION_A);

      await expect(
        update(SESSION_A, first.id, {
          name: "Renamed",
          description: null,
          variants: [{ id: first.variants[0].id, name: "Regular", sku: "KEEP-2", sellingPrice: "10.00" }],
        }),
      ).rejects.toBeInstanceOf(CatalogConflictError);

      const after = await readState(SESSION_A);
      expect(after.counter).toBe(before.counter);
      expect(after.events).toEqual(before.events);
      expect((await getProduct(SESSION_A, first.id)).name).toBe("Coffee beans");
    });

    it("assigns contiguous per-tenant positions under concurrent writers", async () => {
      const [one, two] = await Promise.all([
        create(SESSION_A, productBody({ name: "Concurrent 1", variants: [variant({ sku: "CON-1" })] })),
        create(SESSION_A, productBody({ name: "Concurrent 2", variants: [variant({ sku: "CON-2" })] })),
      ]);

      expect(one.id).not.toBe(two.id);
      const state = await readState(SESSION_A);
      expect(state.counter).toBe(2);
      expect(state.events.map((event) => event.position)).toEqual([1, 2]);
      expect(new Set(state.events.map((event) => event.position)).size).toBe(2);
    });
  });
});
