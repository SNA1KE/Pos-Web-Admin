import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProduct, updateProduct } from "../../src/catalog/service";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { loginEmployee } from "../../src/employees/session";
import { hashEmployeeSessionToken } from "../../src/employees/tokens";
import { openShiftWithEmployeeToken } from "../../src/shifts/service";
import { GET as getCheckoutConfigRoute } from "../../src/app/api/sync/checkout-config/route";
import { POST as postSaleRoute } from "../../src/app/api/sync/sales/route";
import { POST as postSyncRoute } from "../../src/app/api/sync/route";
import {
  createSaleFromDevice,
  getDeviceCheckoutConfig,
  getSale,
  listSales,
  SaleCheckoutNotConfiguredError,
  SaleCheckoutSettingsChangedError,
  SaleConflictError,
  SaleInsufficientStockError,
  SalePriceChangedError,
  SaleShiftNotFoundError,
  SaleTenderError,
  updateCheckoutSettings,
} from "../../src/sales/service";
import { calculateLine, calculateTotals } from "../../src/sales/money";
import { recordAdjustment } from "../../src/inventory/service";
import type { SaleInput } from "../../src/sales/validation";
import {
  asOwnerWithSession,
  createOwnerPool,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  STORE_B,
  TENANT_A,
  TEST_PIN,
  USER_A,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

/** A second store in Tenant A, used to prove same-tenant store isolation on replay. */
const STORE_A_SECOND = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab";

async function seedVariant(
  sessionId = SESSION_A,
  price = "10.000000",
  sku = "ESP-250",
) {
  const product = await createProduct(sessionId, {
    name: "Espresso beans",
    description: "Roasted beans",
    variants: [
      {
        id: null,
        name: "250 g",
        sku,
        barcode: null,
        sellingPrice: price,
        cost: null,
        attributes: null,
      },
    ],
  });
  return { ...product.variants[0]!, productId: product.id };
}

async function addStock(
  variantId: string,
  quantity = "5",
  sessionId = SESSION_A,
  storeId = STORE_A,
) {
  await recordAdjustment(sessionId, {
    storeId,
    variantId,
    direction: "increase",
    quantity,
    reason: "Opening stock",
    reference: null,
    note: null,
    idempotencyKey: randomUUID(),
    lowStockThreshold: undefined,
  });
}

async function configure(
  overrides: Partial<{
    storeId: string;
    currencyCode: string;
    currencyScale: number;
    taxRate: string;
    taxInclusive: boolean;
  }> = {},
) {
  return updateCheckoutSettings(SESSION_A, {
    storeId: overrides.storeId ?? STORE_A,
    currencyCode: overrides.currencyCode ?? "USD",
    currencyScale: overrides.currencyScale ?? 2,
    taxRate: overrides.taxRate ?? "0.1",
    taxInclusive: overrides.taxInclusive ?? false,
    taxRounding: "half_up",
  });
}

async function makeDevice(sessionId = SESSION_A, storeId = STORE_A) {
  return enrollDevice(sessionId, { name: "Terminal A", storeId });
}

let activeShiftId = "";

/** Signs an employee in on the terminal without opening a drawer. */
async function loginFor(device: { token: string }, employeeUserId = USER_A) {
  const login = await loginEmployee(hashDeviceToken(device.token), {
    employeeUserId,
    pin: TEST_PIN,
  });
  return {
    employeeToken: login.employeeSessionToken,
    employeeHash: hashEmployeeSessionToken(login.employeeSessionToken),
  };
}

/** Signs an owner in on the terminal and opens the drawer required by OPS-01. */
async function startShift(device: { token: string }, employeeUserId = USER_A) {
  const login = await loginFor(device, employeeUserId);
  const shift = await openShiftWithEmployeeToken(
    hashDeviceToken(device.token),
    login.employeeHash,
    "100",
  );
  activeShiftId = shift.id;
  return { ...login, shiftId: shift.id };
}

function postSale(
  token: string,
  employeeToken: string,
  input: unknown,
): Promise<Response> {
  return postSaleRoute(
    new Request("http://localhost/api/sync/sales", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-employee-session": employeeToken,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    }),
  );
}

function postSync(token: string, sales: unknown[]): Promise<Response> {
  return postSyncRoute(
    new Request("http://localhost/api/sync", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ sales }),
    }),
  );
}

function getCheckoutConfig(token: string | null): Promise<Response> {
  return getCheckoutConfigRoute(
    new Request("http://localhost/api/sync/checkout-config", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );
}

function saleInput(
  variantId: string,
  overrides: Partial<SaleInput> = {},
): SaleInput {
  return {
    clientSaleId: randomUUID(),
    clientCreatedAt: new Date().toISOString(),
    employeeUserId: USER_A,
    shiftId: activeShiftId,
    currencyCode: "USD",
    currencyScale: 2,
    taxRate: "0.1",
    taxInclusive: false,
    taxRounding: "half_up",
    lines: [{ variantId, quantity: "2", unitPrice: "10" }],
    tenders: [
      {
        tenderType: "cash",
        amount: "25",
        reference: null,
        externalResult: null,
      },
    ],
    ...overrides,
  };
}

async function count(owner: Pool, table: string, where = ""): Promise<number> {
  return asOwnerWithSession(owner, SESSION_A, async (client) => {
    const result = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} ${where}`,
    );
    return result.rows[0]?.n ?? 0;
  });
}

describe("SALE-01 exact money calculations", () => {
  it("uses the configured currency scale and half-up rounding", () => {
    const line = calculateLine({
      unitPrice: "10.005",
      quantity: "1",
      currencyScale: 2,
      taxRate: "0.1",
      taxInclusive: false,
    });
    expect(line.gross).toBe("10.01");
    expect(line.subtotal).toBe("10.01");
    expect(line.tax).toBe("1");
    expect(line.total).toBe("11.01");

    const totals = calculateTotals([line], 2);
    expect(totals).toEqual({
      subtotal: "10.01",
      discountTotal: "0",
      taxTotal: "1",
      total: "11.01",
    });
  });

  it("extracts inclusive tax from the rounded gross", () => {
    const line = calculateLine({
      unitPrice: "9.99",
      quantity: "1",
      currencyScale: 2,
      taxRate: "0.0825",
      taxInclusive: true,
    });
    expect(line.total).toBe("9.99");
    expect(line.tax).toBe("0.76");
    expect(line.subtotal).toBe("9.23");
  });

  it("supports 0-decimal currencies without assuming cents", () => {
    const line = calculateLine({
      unitPrice: "1000",
      quantity: "2",
      currencyScale: 0,
      taxRate: "0.1",
      taxInclusive: false,
    });
    expect(line.subtotal).toBe("2000");
    expect(line.tax).toBe("200");
    expect(line.total).toBe("2200");
  });
});

suite("SALE-01 sales and checkout configuration", () => {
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

  it("requires explicit store configuration and returns it to the device", async () => {
    const { token } = await makeDevice();
    const before = await getDeviceCheckoutConfig(hashDeviceToken(token));
    expect(before.settings).toBeNull();
    expect(before.employees.map((employee) => employee.id)).toContain(USER_A);

    await configure({ currencyCode: "CAD", currencyScale: 2, taxRate: "0.05" });
    const after = await getDeviceCheckoutConfig(hashDeviceToken(token));
    expect(after.settings).toMatchObject({
      storeId: STORE_A,
      currencyCode: "CAD",
      currencyScale: 2,
      taxRate: "0.05",
      taxInclusive: false,
      taxRounding: "half_up",
    });
  });

  it("keeps the sale when commission tracking fails inside the same transaction", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "5");
    const { token } = await makeDevice();
    const session = await startShift({ token });
    await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query(
        "INSERT INTO commission_rules (tenant_id, name, rule_type, rate, currency_code) VALUES ($1, 'All sales', 'percentage', 0.05, 'USD')",
        [TENANT_A],
      ),
    );
    // Make every commission insert fail, as a broken rule or schema drift would.
    await owner.query("ALTER TABLE commission_records ADD CONSTRAINT test_always_fails CHECK (false) NOT VALID");
    try {
      const result = await createSaleFromDevice(
        hashDeviceToken(token),
        session.employeeHash,
        saleInput(variant.id),
      );
      expect(result.sale.status).toBe("completed");
    } finally {
      await owner.query("ALTER TABLE commission_records DROP CONSTRAINT test_always_fails");
    }
    expect(await count(owner, "sales")).toBe(1);
    expect(await count(owner, "commission_records")).toBe(0);
  });

  it("records an atomic sale, snapshot, inventory movement, outbox event and receipt", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "5");
    const { token } = await makeDevice();
    const session = await startShift({ token });

    const input = saleInput(variant.id);
    const result = await createSaleFromDevice(
      hashDeviceToken(token),
      session.employeeHash,
      input,
    );

    expect(result.idempotentReplay).toBe(false);
    expect(result.sale).toMatchObject({
      storeId: STORE_A,
      employeeUserId: USER_A,
      employeeEmail: "owner-a@example.test",
      currencyCode: "USD",
      currencyScale: 2,
      subtotal: "20",
      taxTotal: "2",
      total: "22",
      tendersTotal: "25",
      changeTotal: "3",
      status: "completed",
    });
    expect(result.sale.saleNumber).toBeGreaterThan(0);
    expect(result.sale.lines).toHaveLength(1);
    expect(result.sale.lines[0]).toMatchObject({
      sku: "ESP-250",
      productName: "Espresso beans",
      variantName: "250 g",
      quantity: "2",
      unitPrice: "10",
      subtotal: "20",
      taxRate: "0.1",
      taxAmount: "2",
      lineTotal: "22",
    });
    expect(result.sale.tenders).toHaveLength(1);
    expect(result.sale.tenders[0]).toMatchObject({ tenderType: "cash", amount: "25" });

    expect(await count(owner, "sales")).toBe(1);
    expect(await count(owner, "sale_lines")).toBe(1);
    expect(await count(owner, "sale_tenders")).toBe(1);
    expect(
      await count(
        owner,
        "inventory_movements",
        "WHERE reason = 'sale' AND quantity_delta = -2",
      ),
    ).toBe(1);
    expect(
      await count(owner, "outbox_events", "WHERE event_type = 'sale.completed'"),
    ).toBe(1);
    const outbox = await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query<{ payload: Record<string, unknown> }>(
        "SELECT payload FROM outbox_events WHERE event_type = 'sale.completed'",
      ),
    );
    expect(outbox.rows[0]?.payload).toMatchObject({
      v: 3,
      saleId: result.sale.id,
      shiftId: session.shiftId,
      lines: [{ variantId: variant.id, sku: "ESP-250", variantName: "250 g", quantity: "2" }],
      tenders: [{ tenderType: expect.any(String), amount: expect.any(String) }],
    });

    const stockRows = await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query<{ quantity: string }>(
        "SELECT quantity FROM inventory_balances WHERE store_id = $1 AND variant_id = $2",
        [STORE_A, variant.id],
      ),
    );
    expect(Number(stockRows.rows[0]?.quantity)).toBe(3);

    // Editing the catalog later cannot rewrite the receipt snapshot.
    await updateProduct(SESSION_A, variant.productId, {
      name: "Renamed beans",
      description: "Changed after sale",
      variants: [
        {
          id: variant.id,
          name: "500 g",
          sku: "ESP-500",
          barcode: null,
          sellingPrice: "12.000000",
          cost: null,
          attributes: null,
        },
      ],
    });
    const detail = await getSale(SESSION_A, result.sale.id);
    expect(detail.lines[0]).toMatchObject({
      productName: "Espresso beans",
      variantName: "250 g",
      sku: "ESP-250",
      unitPrice: "10",
    });

    const list = await listSales(SESSION_A, {
      storeId: STORE_A,
      query: "espresso",
      status: "completed",
      from: null,
      to: null,
      limit: 50,
      offset: 0,
    });
    expect(list.total).toBe(1);
    expect(list.items[0]?.id).toBe(result.sale.id);
  });

  it("stores fractional quantities and decrements exact decimal stock", async () => {
    await configure({ taxRate: "0.1" });
    const variant = await seedVariant();
    await addStock(variant.id, "5");
    const { token } = await makeDevice();
    const session = await startShift({ token });

    const result = await createSaleFromDevice(
      hashDeviceToken(token),
      session.employeeHash,
      saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "1.5", unitPrice: "10" }],
        tenders: [
          { tenderType: "cash", amount: "16.5", reference: null, externalResult: null },
        ],
      }),
    );

    expect(result.sale.lines[0]?.quantity).toBe("1.5");
    expect(result.sale.subtotal).toBe("15");
    expect(result.sale.taxTotal).toBe("1.5");
    expect(result.sale.total).toBe("16.5");

    const stockRows = await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query<{ quantity: string }>(
        "SELECT quantity FROM inventory_balances WHERE store_id = $1 AND variant_id = $2",
        [STORE_A, variant.id],
      ),
    );
    expect(stockRows.rows[0]?.quantity).toBe("3.5");
    expect(
      await count(
        owner,
        "inventory_movements",
        "WHERE reason = 'sale' AND quantity_delta = -1.5",
      ),
    ).toBe(1);
  });

  it("never oversells when two checkouts compete for the last unit", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "1");
    const { token } = await makeDevice();
    const session = await startShift({ token });

    const sale = (id: string) =>
      saleInput(variant.id, {
        clientSaleId: id,
        lines: [{ variantId: variant.id, quantity: "1", unitPrice: "10" }],
        tenders: [
          { tenderType: "cash", amount: "11", reference: null, externalResult: null },
        ],
      });
    const results = await Promise.allSettled([
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, sale(randomUUID())),
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, sale(randomUUID())),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(SaleInsufficientStockError);
    }
    expect(await count(owner, "sales")).toBe(1);

    const stockRows = await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query<{ quantity: string }>(
        "SELECT quantity FROM inventory_balances WHERE store_id = $1 AND variant_id = $2",
        [STORE_A, variant.id],
      ),
    );
    expect(stockRows.rows[0]?.quantity).toBe("0");
  });

  it("exposes device checkout config and idempotent sale submission over HTTP", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "3");
    const { token } = await makeDevice();
    const session = await startShift({ token });

    const missing = await getCheckoutConfig(null);
    expect(missing.status).toBe(401);

    const configResponse = await getCheckoutConfig(token);
    expect(configResponse.status).toBe(200);
    const configBody = (await configResponse.json()) as {
      config: { storeId: string; settings: { currencyCode: string } };
    };
    expect(configBody.config.storeId).toBe(STORE_A);
    expect(configBody.config.settings.currencyCode).toBe("USD");

    const input = saleInput(variant.id, {
      lines: [{ variantId: variant.id, quantity: "1", unitPrice: "10" }],
      tenders: [
        { tenderType: "cash", amount: "11", reference: null, externalResult: null },
      ],
    });

    const created = await postSale(token, session.employeeToken, input);
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      sale: { id: string; saleNumber: number };
      idempotentReplay: boolean;
    };
    expect(createdBody.idempotentReplay).toBe(false);

    const replay = await postSale(token, session.employeeToken, input);
    expect(replay.status).toBe(200);
    const replayBody = (await replay.json()) as {
      sale: { id: string };
      idempotentReplay: boolean;
    };
    expect(replayBody.idempotentReplay).toBe(true);
    expect(replayBody.sale.id).toBe(createdBody.sale.id);

    const conflict = await postSale(token, session.employeeToken, {
      ...input,
      tenders: [
        { tenderType: "cash", amount: "12", reference: null, externalResult: null },
      ],
    });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()) as { code: string }).toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(await count(owner, "sales")).toBe(1);

    const malformed = await postSale(token, session.employeeToken, { lines: [] });
    expect(malformed.status).toBe(400);

    await configure({ taxRate: "0.2" });
    const settingsChanged = await postSale(token, session.employeeToken, {
      ...input,
      clientSaleId: randomUUID(),
      taxRate: "0.1",
    });
    expect(settingsChanged.status).toBe(409);
    expect((await settingsChanged.json()) as { code: string }).toMatchObject({
      code: "CHECKOUT_SETTINGS_CHANGED",
    });
    expect(await count(owner, "sales")).toBe(1);
  });

  it("pushes complete sale batches with durable per-item idempotency and rejection", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "2");
    const device = await makeDevice();
    const session = await startShift(device);
    const accepted = saleInput(variant.id);
    const rejected = saleInput(variant.id);

    const batch = await postSync(device.token, [
      { employeeSessionToken: session.employeeToken, sale: accepted },
      { employeeSessionToken: session.employeeToken, sale: rejected },
    ]);
    expect(batch.status).toBe(207);
    const batchBody = (await batch.json()) as {
      results: Array<{ index: number; status: string; clientSaleId?: string }>;
    };
    expect(batchBody.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ index: 0, status: "accepted", clientSaleId: accepted.clientSaleId }),
        expect.objectContaining({ index: 1, status: "rejected", clientSaleId: rejected.clientSaleId }),
      ]),
    );
    expect(await count(owner, "sales")).toBe(1);
    expect(await count(owner, "sale_lines")).toBe(1);
    expect(await count(owner, "sale_tenders")).toBe(1);
    expect(await count(owner, "inventory_movements", "WHERE reason = 'sale'")).toBe(1);
    expect(await count(owner, "outbox_events", "WHERE event_type = 'sale.completed'")).toBe(1);

    const replay = await postSync(device.token, [
      { employeeSessionToken: session.employeeToken, sale: accepted },
    ]);
    expect(replay.status).toBe(200);
    expect((await replay.json()).results[0]).toMatchObject({
      status: "accepted",
      idempotentReplay: true,
    });
    expect(await count(owner, "sales")).toBe(1);

    const conflict = { ...accepted, lines: [{ ...accepted.lines[0], quantity: "1" }] };
    const conflictResponse = await postSync(device.token, [
      { employeeSessionToken: session.employeeToken, sale: conflict },
    ]);
    expect(conflictResponse.status).toBe(207);
    expect((await conflictResponse.json()).results[0]).toMatchObject({
      status: "rejected",
      code: "IDEMPOTENCY_CONFLICT",
    });
    expect(await count(owner, "sales")).toBe(1);
    expect(await count(owner, "sale_tenders")).toBe(1);
    expect(await count(owner, "outbox_events", "WHERE event_type = 'sale.completed'")).toBe(1);
  });

  it("replays the same idempotency key and rejects a material conflict without effects", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "10");
    const { token } = await makeDevice();
    const session = await startShift({ token });
    const input = saleInput(variant.id);

    const first = await createSaleFromDevice(
      hashDeviceToken(token),
      session.employeeHash,
      input,
    );
    const replay = await createSaleFromDevice(hashDeviceToken(token), session.employeeHash, {
      ...input,
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.sale.id).toBe(first.sale.id);
    expect(replay.sale.saleNumber).toBe(first.sale.saleNumber);

    await expect(
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, {
        ...input,
        tenders: [
          {
            tenderType: "cash",
            amount: "24",
            reference: null,
            externalResult: null,
          },
        ],
      }),
    ).rejects.toBeInstanceOf(SaleConflictError);

    expect(await count(owner, "sales")).toBe(1);
    expect(await count(owner, "sale_lines")).toBe(1);
    expect(await count(owner, "sale_tenders")).toBe(1);
    expect(await count(owner, "inventory_movements", "WHERE reason = 'sale'")).toBe(1);
    expect(
      await count(owner, "outbox_events", "WHERE event_type = 'sale.completed'"),
    ).toBe(1);
  });

  it("rejects stale client prices, underpayment and insufficient stock atomically", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "1");
    const { token } = await makeDevice();
    const session = await startShift({ token });

    await expect(
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "1", unitPrice: "9.99" }],
      })),
    ).rejects.toBeInstanceOf(SalePriceChangedError);

    await expect(
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "1", unitPrice: "10" }],
        tenders: [
          { tenderType: "cash", amount: "5", reference: null, externalResult: null },
        ],
      })),
    ).rejects.toBeInstanceOf(SaleTenderError);

    await expect(
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "2", unitPrice: "10" }],
      })),
    ).rejects.toBeInstanceOf(SaleInsufficientStockError);

    await configure({ taxRate: "0.2" });
    await expect(
      createSaleFromDevice(hashDeviceToken(token), session.employeeHash, saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "1", unitPrice: "10" }],
      })),
    ).rejects.toBeInstanceOf(SaleCheckoutSettingsChangedError);

    expect(await count(owner, "sales")).toBe(0);
    expect(await count(owner, "sale_lines")).toBe(0);
    expect(await count(owner, "sale_tenders")).toBe(0);
    expect(await count(owner, "inventory_movements")).toBe(1); // opening stock only
    expect(
      await count(owner, "outbox_events", "WHERE event_type = 'sale.completed'"),
    ).toBe(0);

    const stockRows = await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query<{ quantity: string }>(
        "SELECT quantity FROM inventory_balances WHERE store_id = $1 AND variant_id = $2",
        [STORE_A, variant.id],
      ),
    );
    expect(Number(stockRows.rows[0]?.quantity)).toBe(1);
  });

  it("does not replay a sale into a device at another store in the same tenant", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "5");
    const firstDevice = await makeDevice();
    const firstSession = await startShift(firstDevice);
    const input = saleInput(variant.id);
    const first = await createSaleFromDevice(
      hashDeviceToken(firstDevice.token),
      firstSession.employeeHash,
      input,
    );

    await asOwnerWithSession(owner, SESSION_A, async (client) =>
      client.query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, $3)", [
        STORE_A_SECOND,
        TENANT_A,
        "Store A2",
      ]),
    );
    await owner.query(
      `INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
       VALUES ($1, $2, $3, $2)`,
      [TENANT_A, USER_A, STORE_A_SECOND],
    );
    await configure({ storeId: STORE_A_SECOND });
    await addStock(variant.id, "5", SESSION_A, STORE_A_SECOND);
    const secondDevice = await makeDevice(SESSION_A, STORE_A_SECOND);
    const secondSession = await startShift(secondDevice);

    await expect(
      createSaleFromDevice(
        hashDeviceToken(secondDevice.token),
        secondSession.employeeHash,
        input,
      ),
    ).rejects.toBeInstanceOf(SaleConflictError);
    expect(await count(owner, "sales")).toBe(1);
    expect(first.sale.storeId).toBe(STORE_A);
  });

  it("rejects a drawer opened on a different device for the same employee and store", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "5");
    const drawerDevice = await makeDevice();
    await startShift(drawerDevice);

    const secondDevice = await makeDevice();
    const secondSession = await loginFor(secondDevice);

    await expect(
      createSaleFromDevice(
        hashDeviceToken(secondDevice.token),
        secondSession.employeeHash,
        saleInput(variant.id),
      ),
    ).rejects.toBeInstanceOf(SaleShiftNotFoundError);
    expect(await count(owner, "sales")).toBe(0);
  });

  it("keeps tenant and store isolation for config, sales and sale detail", async () => {
    await configure();
    const variant = await seedVariant();
    await addStock(variant.id, "3");
    const { token } = await makeDevice();
    const session = await startShift({ token });
    const result = await createSaleFromDevice(
      hashDeviceToken(token),
      session.employeeHash,
      saleInput(variant.id, {
        lines: [{ variantId: variant.id, quantity: "1", unitPrice: "10" }],
        tenders: [
          { tenderType: "cash", amount: "11", reference: null, externalResult: null },
        ],
      }),
    );

    await expect(getSale(SESSION_B, result.sale.id)).rejects.toThrow(/not found/i);
    const listB = await listSales(SESSION_B, {
      storeId: STORE_B,
      query: null,
      status: null,
      from: null,
      to: null,
      limit: 50,
      offset: 0,
    });
    expect(listB.total).toBe(0);

    const bDevice = await makeDevice(SESSION_B, STORE_B);
    const configB = await getDeviceCheckoutConfig(hashDeviceToken(bDevice.token));
    expect(configB.storeId).toBe(STORE_B);
    expect(configB.settings).toBeNull();
    const bLogin = await loginFor(bDevice, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    await expect(
      createSaleFromDevice(
        hashDeviceToken(bDevice.token),
        bLogin.employeeHash,
        saleInput(variant.id, { employeeUserId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
      ),
    ).rejects.toBeInstanceOf(SaleCheckoutNotConfiguredError);
  });
});
