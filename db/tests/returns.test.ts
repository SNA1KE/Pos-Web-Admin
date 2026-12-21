import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProduct } from "../../src/catalog/service";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { loginEmployee } from "../../src/employees/session";
import { hashEmployeeSessionToken } from "../../src/employees/tokens";
import { recordAdjustment } from "../../src/inventory/service";
import {
  completeReturn,
  createReturn,
  getReturn,
  rejectReturn,
  voidSale,
} from "../../src/returns/service";
import { prorateMoney } from "../../src/sales/money";
import { createSaleFromDevice, updateCheckoutSettings } from "../../src/sales/service";
import type { SaleInput } from "../../src/sales/validation";
import {
  closeShiftFromAdmin,
  getShift,
  getZReport,
  openShiftWithEmployeeToken,
} from "../../src/shifts/service";
import {
  asOwnerWithSession,
  createOwnerPool,
  createSessionFor,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_A,
  TENANT_A,
  TEST_PIN,
  USER_A,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

describe("prorateMoney", () => {
  it("rounds half up and handles fractional quantities", () => {
    expect(prorateMoney("10", "1", "3", 2)).toBe("3.33");
    expect(prorateMoney("0.05", "1", "2", 2)).toBe("0.03");
    expect(prorateMoney("9.99", "0.25", "1.5", 2)).toBe("1.67");
    expect(prorateMoney("9.99", "1.5", "1.5", 2)).toBe("9.99");
  });
});

suite("RET-02 returns, voids and Z-reports", () => {
  let owner: Pool;
  let variantId: string;
  let deviceHash: string;
  let employeeHash: string;
  let shiftId: string;

  beforeAll(() => {
    owner = createOwnerPool();
  });
  afterAll(async () => {
    await owner.end();
    await closePool();
  });

  beforeEach(async () => {
    await seedBaseline(owner);
    await updateCheckoutSettings(SESSION_A, {
      storeId: STORE_A,
      currencyCode: "USD",
      currencyScale: 2,
      taxRate: "0.1",
      taxInclusive: false,
      taxRounding: "half_up",
    });
    const product = await createProduct(SESSION_A, {
      name: "Beans",
      description: null,
      variants: [
        {
          id: null,
          name: "250 g",
          sku: "BEAN",
          barcode: null,
          sellingPrice: "3.35",
          cost: null,
          attributes: null,
        },
      ],
    });
    variantId = product.variants[0]!.id;
    await recordAdjustment(SESSION_A, {
      storeId: STORE_A,
      variantId,
      direction: "increase",
      quantity: "10",
      reason: "Opening stock",
      reference: null,
      note: null,
      idempotencyKey: randomUUID(),
      lowStockThreshold: undefined,
    });
    const device = await enrollDevice(SESSION_A, { name: "Till", storeId: STORE_A });
    deviceHash = hashDeviceToken(device.token);
    const login = await loginEmployee(deviceHash, { employeeUserId: USER_A, pin: TEST_PIN });
    employeeHash = hashEmployeeSessionToken(login.employeeSessionToken);
    shiftId = (await openShiftWithEmployeeToken(deviceHash, employeeHash, "100")).id;
  });

  /** 3 x 3.35 = 10.05 + 1.01 tax = 11.06 (does not divide evenly by 3). */
  async function sell(tenders?: SaleInput["tenders"]) {
    const { sale } = await createSaleFromDevice(deviceHash, employeeHash, {
      clientSaleId: randomUUID(),
      clientCreatedAt: new Date().toISOString(),
      employeeUserId: USER_A,
      shiftId,
      currencyCode: "USD",
      currencyScale: 2,
      taxRate: "0.1",
      taxInclusive: false,
      taxRounding: "half_up",
      lines: [{ variantId, quantity: "3", unitPrice: "3.35" }],
      tenders: tenders ?? [
        { tenderType: "cash", amount: "20", reference: null, externalResult: null },
      ],
    });
    expect(sale.total).toBe("11.06");
    return sale;
  }

  type Sale = Awaited<ReturnType<typeof sell>>;
  const request = (sale: Sale, quantity: string, extra: { id?: string; damaged?: boolean } = {}) =>
    createReturn(SESSION_A, {
      clientReturnId: extra.id ?? randomUUID(),
      saleId: sale.id,
      lines: [{ saleLineId: sale.lines[0]!.id, quantity }],
      reason: "Changed mind",
      disposition: extra.damaged ? "damaged" : "restock",
    });
  const payCash = (id: string) =>
    completeReturn(SESSION_A, id, { refundMethod: "cash", shiftId, reference: null });

  const scalar = (query: string) =>
    asOwnerWithSession(owner, SESSION_A, async (client) =>
      String((await client.query<{ v: unknown }>(query)).rows[0]?.v),
    );
  const stock = () => scalar("SELECT quantity::text AS v FROM inventory_balances");

  it("partial returns restock and refund exactly what was paid, then stop", async () => {
    const sale = await sell();
    expect(await stock()).toBe("7");

    const totals: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const done = await payCash((await request(sale, "1")).id);
      expect(done.status).toBe("completed");
      expect(done.refunds).toHaveLength(1);
      totals.push(done.total);
    }
    expect(totals).toEqual(["3.69", "3.68", "3.69"]);
    expect(await scalar("SELECT sum(amount)::numeric(19,2)::text AS v FROM refunds")).toBe("11.06");
    expect(await stock()).toBe("10");
    await expect(request(sale, "1")).rejects.toMatchObject({ status: 409 });

    // Float is all that is left in the drawer.
    expect((await getShift(SESSION_A, shiftId)).expectedCash).toBe("100");
    expect(
      await scalar("SELECT count(*)::int AS v FROM outbox_events WHERE payload->>'reason'='return'"),
    ).toBe("3");
  });

  it("is idempotent for repeated requests", async () => {
    const sale = await sell();
    const id = randomUUID();
    await request(sale, "3", { id });
    expect((await request(sale, "3", { id })).id).toBe(id);
    await payCash(id);
    await payCash(id);
    expect(await scalar("SELECT count(*)::int AS v FROM refunds")).toBe("1");
    expect(await stock()).toBe("10");
  });

  it("does not restock damaged goods, and rejecting frees the quantity", async () => {
    const sale = await sell();
    const rejected = await request(sale, "3");
    expect((await rejectReturn(SESSION_A, rejected.id, "No receipt")).status).toBe("rejected");
    await expect(payCash(rejected.id)).rejects.toMatchObject({ status: 409 });
    expect(await stock()).toBe("7");

    await payCash((await request(sale, "3", { damaged: true })).id);
    expect(await stock()).toBe("7");
  });

  it("voids a split-tender sale back to each tender and leaves the sale row intact", async () => {
    const sale = await sell([
      { tenderType: "external_terminal", amount: "6", reference: "A1", externalResult: null },
      { tenderType: "cash", amount: "10", reference: null, externalResult: null },
    ]);
    const voided = await voidSale(SESSION_A, sale.id, "Rang up twice");
    expect(voided.kind).toBe("void");
    expect(
      voided.refunds.map((r) => [r.method, r.amount]).sort((a, b) => a[0]!.localeCompare(b[0]!)),
    ).toEqual([
      ["cash", "5.06"],
      ["external_terminal", "6"],
    ]);
    expect(await stock()).toBe("10");
    expect((await voidSale(SESSION_A, sale.id, "again")).id).toBe(voided.id);
    await expect(request(sale, "1")).rejects.toMatchObject({ status: 409 });
    expect(await scalar("SELECT total::numeric(19,2)::text AS v FROM sales")).toBe("11.06");
  });

  it("reports and closes a shift once, with refunds in the figures", async () => {
    const sale = await sell();
    await sell();
    await voidSale(SESSION_A, sale.id, "Mistake");
    await closeShiftFromAdmin(SESSION_A, shiftId, "110.06", null);

    const report = await getZReport(SESSION_A, shiftId);
    expect(report.shift).toMatchObject({
      status: "closed",
      saleCount: 2,
      cashRefundsTotal: "11.06",
      expectedCash: "111.06",
      variance: "-1",
    });
    expect(report).toMatchObject({ salesTotal: "22.12", netTotal: "11.06" });
    expect(report.refunds).toEqual([{ method: "cash", count: 1, amount: "11.06" }]);
  });

  it("refuses voids and drawer refunds after the shift closes", async () => {
    const sale = await sell();
    const ret = await request(sale, "1");
    await closeShiftFromAdmin(SESSION_A, shiftId, "111.06", null);
    await expect(voidSale(SESSION_A, sale.id, "late")).rejects.toMatchObject({ status: 409 });
    await expect(payCash(ret.id)).rejects.toMatchObject({ status: 409 });

    const done = await completeReturn(SESSION_A, ret.id, {
      refundMethod: "cash",
      shiftId: null,
      reference: null,
    });
    expect(done.refunds[0]?.shiftId).toBeNull();
    expect((await getShift(SESSION_A, shiftId)).expectedCash).toBe("111.06");
  });

  it("enforces manager role and tenant isolation", async () => {
    const sale = await sell();
    const ret = await request(sale, "1");
    const cashier = await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: "cashier@example.test",
      sessionId: randomUUID(),
      userId: randomUUID(),
      role: "cashier",
    });
    const cash = { refundMethod: "cash" as const, shiftId: null, reference: null };
    await expect(completeReturn(cashier, ret.id, cash)).rejects.toMatchObject({ status: 403 });
    await expect(rejectReturn(cashier, ret.id, "x")).rejects.toMatchObject({ status: 403 });
    await expect(voidSale(cashier, sale.id, "x")).rejects.toMatchObject({ status: 403 });
    await expect(getZReport(cashier, shiftId)).rejects.toThrow(/role/i);

    await expect(getReturn(SESSION_B, ret.id)).rejects.toMatchObject({ status: 404 });
    await expect(completeReturn(SESSION_B, ret.id, cash)).rejects.toMatchObject({ status: 404 });
    await expect(voidSale(SESSION_B, sale.id, "x")).rejects.toThrow(/not found/i);
  });
});
