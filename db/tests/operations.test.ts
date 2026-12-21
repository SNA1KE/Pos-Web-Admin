import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { loginEmployee } from "../../src/employees/session";
import { hashEmployeeSessionToken } from "../../src/employees/tokens";
import { generateCSV, parseCSV } from "../../src/imports/csv";
import { exportProducts, importProducts, importStock } from "../../src/imports/service";
import { getStockItem } from "../../src/inventory/service";
import { closeTransfer, listTransfers, sendTransfer } from "../../src/inventory/transfers";
import { countLowStock, getSalesReport, todayIn } from "../../src/reports/sales-report";
import { voidSale } from "../../src/returns/service";
import { createSaleFromDevice, updateCheckoutSettings } from "../../src/sales/service";
import { openShiftWithEmployeeToken } from "../../src/shifts/service";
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
const STORE_A2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const PRODUCTS = "name,variant,sku,selling_price\r\nTea,Green,tea-g,4.50\r\nTea,Black,tea-b,4.00\r\n";

describe("CSV", () => {
  it("round-trips quotes, commas and line breaks, and disarms formulas", () => {
    const rows = [["a,b", 'say "hi"', "two\r\nlines", ""]];
    expect(parseCSV(generateCSV(rows))).toEqual(rows);
    expect(parseCSV("\uFEFFx,y\n\n1,2")).toEqual([["x", "y"], ["1", "2"]]);
    expect(generateCSV([['=A1,"x"']])).toBe('"\'=A1,""x"""\r\n');
  });
});

suite("transfers, imports and reports", () => {
  let owner: Pool;
  let teaId: string;

  beforeAll(() => {
    owner = createOwnerPool();
  });
  afterAll(async () => {
    await owner.end();
    await closePool();
  });

  const stock = async (storeId: string) =>
    (await getStockItem(SESSION_A, storeId, teaId)).quantity;

  beforeEach(async () => {
    await seedBaseline(owner);
    await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, 'Store A2')", [
        STORE_A2,
        TENANT_A,
      ]),
    );
    expect(await importProducts(SESSION_A, PRODUCTS)).toEqual({ imported: 1, errors: [] });
    const file = "sku,quantity\nTEA-G,10\nNOPE,1\ntea-b,zero\n";
    const first = await importStock(SESSION_A, STORE_A, file);
    expect(first.imported).toBe(1);
    expect(first.errors.map((error) => error.row)).toEqual([3, 4]);
    // The same file again must not add the stock twice.
    await importStock(SESSION_A, STORE_A, file);
    const found = await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query("SELECT id FROM product_variants WHERE sku = 'TEA-G'"),
    );
    teaId = found.rows[0].id;
    expect(await stock(STORE_A)).toBe("10");
  });

  it("reports existing SKUs and exports in the import format", async () => {
    const again = await importProducts(SESSION_A, PRODUCTS);
    expect(again.imported).toBe(0);
    expect(again.errors).toHaveLength(1);
    const exported = parseCSV(await exportProducts(SESSION_A));
    expect(exported.map((row) => row[3])).toEqual(["sku", "TEA-B", "TEA-G"]);
    expect(await exportProducts(SESSION_B)).not.toContain("TEA");
  });

  it("moves stock out on send, in on receipt, and back on cancel", async () => {
    const input = {
      id: randomUUID(),
      fromStoreId: STORE_A,
      toStoreId: STORE_A2,
      sku: "tea-g",
      quantity: "4",
      note: null,
    };
    await sendTransfer(SESSION_A, input);
    await sendTransfer(SESSION_A, input); // retry
    expect([await stock(STORE_A), await stock(STORE_A2)]).toEqual(["6", "0"]);

    await closeTransfer(SESSION_A, input.id, "received");
    await closeTransfer(SESSION_A, input.id, "received"); // retry
    expect([await stock(STORE_A), await stock(STORE_A2)]).toEqual(["6", "4"]);
    await expect(closeTransfer(SESSION_A, input.id, "cancelled")).rejects.toMatchObject({
      status: 409,
    });

    const second = { ...input, id: randomUUID(), quantity: "6" };
    await sendTransfer(SESSION_A, second);
    await closeTransfer(SESSION_A, second.id, "cancelled");
    expect([await stock(STORE_A), await stock(STORE_A2)]).toEqual(["6", "4"]);
    expect((await listTransfers(SESSION_A)).map((row) => row.status).sort()).toEqual([
      "cancelled",
      "received",
    ]);
  });

  it("refuses overdrawn, same-store and cross-tenant transfers", async () => {
    const send = (change: object) =>
      sendTransfer(SESSION_A, {
        id: randomUUID(),
        fromStoreId: STORE_A,
        toStoreId: STORE_A2,
        sku: "TEA-G",
        quantity: "1",
        note: null,
        ...change,
      });
    await expect(send({ quantity: "10.5" })).rejects.toMatchObject({ status: 409 });
    await expect(send({ quantity: "0" })).rejects.toMatchObject({ status: 400 });
    await expect(send({ toStoreId: STORE_A })).rejects.toMatchObject({ status: 400 });
    await expect(send({ toStoreId: STORE_B })).rejects.toMatchObject({ status: 404 });
    await expect(send({ fromStoreId: STORE_B })).rejects.toMatchObject({ status: 403 });
    expect(await stock(STORE_A)).toBe("10");
    const { id } = await send({});
    await expect(closeTransfer(SESSION_B, id, "received")).rejects.toMatchObject({ status: 404 });
    expect(await listTransfers(SESSION_B)).toEqual([]);
  });

  it("reports sales, returns and payments, isolated by tenant and store", async () => {
    await updateCheckoutSettings(SESSION_A, {
      storeId: STORE_A,
      currencyCode: "USD",
      currencyScale: 2,
      taxRate: "0.1",
      taxInclusive: false,
      taxRounding: "half_up",
    });
    const device = hashDeviceToken(
      (await enrollDevice(SESSION_A, { name: "Till", storeId: STORE_A })).token,
    );
    const login = await loginEmployee(device, { employeeUserId: USER_A, pin: TEST_PIN });
    const employee = hashEmployeeSessionToken(login.employeeSessionToken);
    const shiftId = (await openShiftWithEmployeeToken(device, employee, "0")).id;
    const sell = async (quantity: string) =>
      (
        await createSaleFromDevice(device, employee, {
          clientSaleId: randomUUID(),
          clientCreatedAt: new Date().toISOString(),
          employeeUserId: USER_A,
          shiftId,
          currencyCode: "USD",
          currencyScale: 2,
          taxRate: "0.1",
          taxInclusive: false,
          taxRounding: "half_up",
          lines: [{ variantId: teaId, quantity, unitPrice: "4.5" }],
          tenders: [{ tenderType: "cash", amount: "20", reference: null, externalResult: null }],
        } as Parameters<typeof createSaleFromDevice>[2])
      ).sale;
    await sell("2"); // 9.00 + 0.90
    await voidSale(SESSION_A, (await sell("1")).id, "Mistake"); // 4.50 + 0.45

    const today = todayIn("UTC");
    const query = { from: today, to: today, timeZone: "UTC", storeId: null };
    const report = await getSalesReport(SESSION_A, query);
    expect(report.summary).toEqual([
      {
        currency: "USD",
        saleCount: 2,
        sales: "14.85",
        discounts: "0.00",
        returns: "4.95",
        net: "9.90",
        tax: "0.90",
        averageSale: "7.43",
      },
    ]);
    expect(report.byDay).toEqual([
      { label: today, currency: "USD", saleCount: 2, sales: "14.85" },
    ]);
    expect(report.byPayment).toEqual([
      { method: "cash", currency: "USD", received: "14.85", refunded: "4.95" },
    ]);
    expect(report.byEmployee).toHaveLength(1);
    expect(report.topProducts[0]).toMatchObject({ sku: "TEA-G", quantity: "3", sales: "14.85" });

    expect((await getSalesReport(SESSION_A, { ...query, storeId: STORE_A2 })).summary).toEqual([]);
    expect((await getSalesReport(SESSION_B, query)).summary).toEqual([]);
    await expect(getSalesReport(SESSION_A, { ...query, to: "2020-01-01" })).rejects.toMatchObject({
      status: 400,
    });
    expect(await countLowStock(SESSION_A)).toBe(0);
  });
});
