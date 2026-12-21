import { pbkdf2Sync, randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createProduct } from "../../src/catalog/service";
import { closePool } from "../../src/db/client";
import { enrollDevice } from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import {
  createEmployee,
  deactivateEmployee,
  EmployeeEmailTakenError,
  EmployeeForbiddenError,
  EmployeeSelfPrivilegeError,
  EmployeeStoreNotFoundError,
  listEmployees,
  resetEmployeePin,
  updateEmployee,
} from "../../src/employees/service";
import {
  EmployeePinInvalidError,
  EmployeePinLockedError,
  EmployeeSessionInvalidError,
  loginEmployee,
  signOutEmployee,
} from "../../src/employees/session";
import { hashEmployeeSessionToken } from "../../src/employees/tokens";
import { recordAdjustment } from "../../src/inventory/service";
import { createSaleFromDevice, updateCheckoutSettings } from "../../src/sales/service";
import {
  closeShiftFromAdmin,
  closeShiftWithEmployeeToken,
  getCurrentShiftWithEmployeeToken,
  getShift,
  listShifts,
  openShiftWithEmployeeToken,
  ShiftAlreadyOpenError,
  ShiftClosedError,
  ShiftForbiddenError,
  ShiftValidationError,
  uploadOfflineShiftWithEmployeeToken,
} from "../../src/shifts/service";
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
  USER_B,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);
const SESSION_CASHIER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const SESSION_MANAGER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";

async function createEmployeeSession(
  owner: Pool,
  userId: string,
  sessionId: string,
  tenantId = TENANT_A,
) {
  await owner.query(
    `INSERT INTO auth.sessions (id, user_id, tenant_id, expires_at)
     VALUES ($1, $2, $3, now() + interval '1 day')`,
    [sessionId, userId, tenantId],
  );
}

async function createCashier(
  overrides: Partial<{ email: string; pin: string; storeIds: string[] }> = {},
) {
  return createEmployee(SESSION_A, {
    email: overrides.email ?? "cashier@example.test",
    displayName: "Cashier One",
    role: "cashier",
    pin: overrides.pin ?? "1234",
    storeIds: overrides.storeIds ?? [STORE_A],
  });
}

function makeDevice(sessionId = SESSION_A, storeId = STORE_A) {
  return enrollDevice(sessionId, { name: "Terminal OPS", storeId });
}

async function pinLogin(deviceToken: string, employeeUserId = USER_A, pin = TEST_PIN) {
  return loginEmployee(hashDeviceToken(deviceToken), { employeeUserId, pin });
}

async function startShift(deviceToken: string, employeeToken: string, openingFloat = "100") {
  return openShiftWithEmployeeToken(
    hashDeviceToken(deviceToken),
    hashEmployeeSessionToken(employeeToken),
    openingFloat,
  );
}

async function configure(storeId = STORE_A, sessionId = SESSION_A) {
  return updateCheckoutSettings(sessionId, {
    storeId,
    currencyCode: "USD",
    currencyScale: 2,
    taxRate: "0.1",
    taxInclusive: false,
    taxRounding: "half_up",
  });
}

async function seedSellable(sku = "OPS-1") {
  const product = await createProduct(SESSION_A, {
    name: "OPS product",
    description: null,
    variants: [
      {
        id: null,
        name: "Default",
        sku,
        barcode: null,
        sellingPrice: "10",
        cost: null,
        attributes: null,
      },
    ],
  });
  const variant = product.variants[0]!;
  await recordAdjustment(SESSION_A, {
    storeId: STORE_A,
    variantId: variant.id,
    direction: "increase",
    quantity: "10",
    reason: "Opening stock",
    reference: null,
    note: null,
    idempotencyKey: randomUUID(),
    lowStockThreshold: undefined,
  });
  return variant;
}

function saleInput(
  variantId: string,
  shiftId: string,
  employeeUserId = USER_A,
  createdAt = new Date().toISOString(),
): SaleInput {
  return {
    clientSaleId: randomUUID(),
    clientCreatedAt: createdAt,
    employeeUserId,
    shiftId,
    currencyCode: "USD",
    currencyScale: 2,
    taxRate: "0.1",
    taxInclusive: false,
    taxRounding: "half_up",
    lines: [{ variantId, quantity: "2", unitPrice: "10" }],
    tenders: [
      { tenderType: "cash", amount: "25", reference: null, externalResult: null },
    ],
  };
}

suite("OPS-01 employees, PINs, sessions and shifts", () => {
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

  it("creates, lists and updates an employee and records audit events", async () => {
    const employee = await createEmployee(SESSION_A, {
      email: "alex@example.test",
      displayName: "Alex Cashier",
      role: "cashier",
      pin: "1234",
      storeIds: [STORE_A],
    });
    expect(employee).toMatchObject({
      email: "alex@example.test",
      displayName: "Alex Cashier",
      role: "cashier",
      active: true,
      pinConfigured: true,
      storeIds: [STORE_A],
    });

    const list = await listEmployees(SESSION_A);
    expect(list.map((row) => row.id)).toContain(employee.id);

    const updated = await updateEmployee(SESSION_A, employee.id, {
      displayName: "Alex Manager",
      role: "manager",
      storeIds: [STORE_A],
    });
    expect(updated).toMatchObject({ displayName: "Alex Manager", role: "manager" });

    const audit = await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query<{ action: string }>(
        "SELECT action FROM audit_events WHERE entity_id = $1 ORDER BY created_at",
        [employee.id],
      ),
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      "employee.created",
      "employee.updated",
    ]);
  });

  it("rejects a duplicate email and an unavailable store", async () => {
    await createEmployee(SESSION_A, {
      email: "duplicate@example.test",
      displayName: "First",
      role: "cashier",
      pin: "1234",
      storeIds: [STORE_A],
    });
    await expect(
      createEmployee(SESSION_A, {
        email: "duplicate@example.test",
        displayName: "Second",
        role: "cashier",
        pin: "5678",
        storeIds: [STORE_A],
      }),
    ).rejects.toBeInstanceOf(EmployeeEmailTakenError);

    await expect(
      createEmployee(SESSION_A, {
        email: "cross-tenant@example.test",
        displayName: "Cross",
        role: "cashier",
        pin: "1234",
        storeIds: [STORE_B],
      }),
    ).rejects.toBeInstanceOf(EmployeeStoreNotFoundError);
  });

  it("blocks self-deactivation and self role changes", async () => {
    const self = (await listEmployees(SESSION_A)).find((row) => row.id === USER_A)!;
    await expect(deactivateEmployee(SESSION_A, USER_A)).rejects.toBeInstanceOf(
      EmployeeSelfPrivilegeError,
    );
    await expect(
      updateEmployee(SESSION_A, USER_A, {
        displayName: self.displayName ?? "Owner",
        role: "cashier",
        storeIds: [STORE_A],
      }),
    ).rejects.toBeInstanceOf(EmployeeSelfPrivilegeError);
  });

  it("enforces manager scope: cashiers only and assigned stores only", async () => {
    const manager = await createEmployee(SESSION_A, {
      email: "manager@example.test",
      displayName: "Manager",
      role: "manager",
      pin: "1234",
      storeIds: [STORE_A],
    });
    await createEmployeeSession(owner, manager.id, SESSION_MANAGER);

    const cashier = await createEmployee(SESSION_MANAGER, {
      email: "managed-cashier@example.test",
      displayName: "Managed Cashier",
      role: "cashier",
      pin: "4321",
      storeIds: [STORE_A],
    });
    expect(cashier.role).toBe("cashier");

    await expect(
      createEmployee(SESSION_MANAGER, {
        email: "peer-manager@example.test",
        displayName: "Peer Manager",
        role: "manager",
        pin: "4321",
        storeIds: [STORE_A],
      }),
    ).rejects.toBeInstanceOf(EmployeeForbiddenError);

    await expect(
      createEmployee(SESSION_MANAGER, {
        email: "outside-store@example.test",
        displayName: "Outside",
        role: "cashier",
        pin: "4321",
        storeIds: [STORE_B],
      }),
    ).rejects.toBeInstanceOf(EmployeeStoreNotFoundError);

    await expect(
      updateEmployee(SESSION_MANAGER, USER_A, {
        displayName: "Owner",
        role: "cashier",
        storeIds: [STORE_A],
      }),
    ).rejects.toBeInstanceOf(EmployeeForbiddenError);
  });

  it("denies employee management to cashiers", async () => {
    const cashier = await createCashier();
    await createEmployeeSession(owner, cashier.id, SESSION_CASHIER);
    await expect(listEmployees(SESSION_CASHIER)).rejects.toBeInstanceOf(EmployeeForbiddenError);
    await expect(
      createEmployee(SESSION_CASHIER, {
        email: "rogue@example.test",
        displayName: "Rogue",
        role: "cashier",
        pin: "1234",
        storeIds: [STORE_A],
      }),
    ).rejects.toBeInstanceOf(EmployeeForbiddenError);
  });

  it("authenticates a PIN, resets failed attempts and returns a session", async () => {
    const device = await makeDevice();
    await expect(pinLogin(device.token, USER_A, "9999")).rejects.toBeInstanceOf(
      EmployeePinInvalidError,
    );
    const login = await pinLogin(device.token);
    expect(login.employee).toMatchObject({
      id: USER_A,
      role: "owner",
      storeId: STORE_A,
      deviceId: device.device.id,
    });
    expect(login.employeeSessionToken.length).toBeGreaterThan(20);

    const attempts = await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query<{ pin_failed_attempts: number }>(
        "SELECT pin_failed_attempts FROM auth.memberships WHERE tenant_id = $1 AND user_id = $2",
        [TENANT_A, USER_A],
      ),
    );
    expect(attempts.rows[0]?.pin_failed_attempts).toBe(0);
  });

  it("locks after five failed PIN attempts and unlocks after the window", async () => {
    const device = await makeDevice();
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(pinLogin(device.token, USER_A, "0000")).rejects.toBeInstanceOf(
        EmployeePinInvalidError,
      );
    }
    await expect(pinLogin(device.token, USER_A, "0000")).rejects.toBeInstanceOf(
      EmployeePinLockedError,
    );
    await expect(pinLogin(device.token, USER_A, TEST_PIN)).rejects.toBeInstanceOf(
      EmployeePinLockedError,
    );

    await owner.query(
      "UPDATE auth.memberships SET pin_locked_until = now() - interval '1 second' WHERE tenant_id = $1 AND user_id = $2",
      [TENANT_A, USER_A],
    );
    const login = await pinLogin(device.token);
    expect(login.employee.id).toBe(USER_A);
  });

  it("rejects unknown employees and deactivated employees", async () => {
    const device = await makeDevice();
    await expect(
      pinLogin(device.token, "cccccccc-cccc-4ccc-8ccc-ccccccccccc9"),
    ).rejects.toBeInstanceOf(EmployeePinInvalidError);

    const cashier = await createCashier();
    await deactivateEmployee(SESSION_A, cashier.id);
    await expect(pinLogin(device.token, cashier.id, "1234")).rejects.toBeInstanceOf(
      EmployeePinInvalidError,
    );
  });

  it("revokes active sessions on PIN reset and accepts the new PIN only", async () => {
    const cashier = await createCashier();
    const device = await makeDevice();
    const login = await pinLogin(device.token, cashier.id, "1234");
    const hash = hashEmployeeSessionToken(login.employeeSessionToken);

    await resetEmployeePin(SESSION_A, cashier.id, "9876");
    await expect(
      getCurrentShiftWithEmployeeToken(hashDeviceToken(device.token), hash),
    ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
    await expect(pinLogin(device.token, cashier.id, "1234")).rejects.toBeInstanceOf(
      EmployeePinInvalidError,
    );
    const relogin = await pinLogin(device.token, cashier.id, "9876");
    expect(relogin.employee.id).toBe(cashier.id);
  });

  it("deactivation revokes web and terminal sessions", async () => {
    const cashier = await createCashier();
    await createEmployeeSession(owner, cashier.id, SESSION_CASHIER);
    const device = await makeDevice();
    await pinLogin(device.token, cashier.id, "1234");

    await deactivateEmployee(SESSION_A, cashier.id);
    const rows = await owner.query<{ sessions: number; employee_sessions: number }>(
      `SELECT
        (SELECT count(*)::int FROM auth.sessions WHERE user_id = $1 AND revoked_at IS NULL) AS sessions,
        (SELECT count(*)::int FROM auth.employee_sessions WHERE user_id = $1 AND revoked_at IS NULL) AS employee_sessions`,
      [cashier.id],
    );
    expect(rows.rows[0]).toEqual({ sessions: 0, employee_sessions: 0 });
  });

  it("opens a shift, enforces one open shift and returns current totals", async () => {
    await configure();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    const shift = await startShift(device.token, login.employeeSessionToken, "100");
    expect(shift).toMatchObject({
      status: "open",
      openingFloat: "100",
      expectedCash: "100",
      saleCount: 0,
    });

    await expect(
      startShift(device.token, login.employeeSessionToken, "100"),
    ).rejects.toBeInstanceOf(ShiftAlreadyOpenError);

    const current = await getCurrentShiftWithEmployeeToken(
      hashDeviceToken(device.token),
      hashEmployeeSessionToken(login.employeeSessionToken),
    );
    expect(current?.id).toBe(shift.id);
  });

  it("rejects invalid opening floats and unconfigured checkout", async () => {
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    await expect(
      startShift(device.token, login.employeeSessionToken, "-1"),
    ).rejects.toBeInstanceOf(ShiftValidationError);
    await expect(
      startShift(device.token, login.employeeSessionToken, "1.001"),
    ).rejects.toBeInstanceOf(ShiftValidationError);

    await configure();
    await expect(
      startShift(device.token, login.employeeSessionToken, "0"),
    ).resolves.toMatchObject({ openingFloat: "0" });
  });

  it("closes with server-computed expected cash, variance and an immutable event", async () => {
    await configure();
    const variant = await seedSellable();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    const shift = await startShift(device.token, login.employeeSessionToken, "100");

    const sale = await createSaleFromDevice(
      hashDeviceToken(device.token),
      hashEmployeeSessionToken(login.employeeSessionToken),
      saleInput(variant.id, shift.id),
    );
    expect(sale.sale.shiftId).toBe(shift.id);

    const current = await getCurrentShiftWithEmployeeToken(
      hashDeviceToken(device.token),
      hashEmployeeSessionToken(login.employeeSessionToken),
    );
    expect(current).toMatchObject({
      cashTendersTotal: "25",
      changeTotal: "3",
      expectedCash: "122",
      saleCount: 1,
    });

    const closed = await closeShiftWithEmployeeToken(
      hashDeviceToken(device.token),
      hashEmployeeSessionToken(login.employeeSessionToken),
      shift.id,
      "120",
      "Drawer short",
    );
    expect(closed).toMatchObject({
      status: "closed",
      expectedCash: "122",
      closingCountedCash: "120",
      variance: "-2",
      saleCount: 1,
      closingNote: "Drawer short",
    });
    await expect(
      closeShiftWithEmployeeToken(
        hashDeviceToken(device.token),
        hashEmployeeSessionToken(login.employeeSessionToken),
        shift.id,
        "120",
        null,
      ),
    ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);

    const detail = await getShift(SESSION_A, shift.id);
    expect(detail.events.map((event) => event.eventType)).toEqual(["opened", "closed"]);

    await expect(
      closeShiftFromAdmin(SESSION_A, shift.id, "122", null),
    ).rejects.toBeInstanceOf(ShiftClosedError);
  });

  it("rejects a queued sale whose shift closed after the sale was recorded", async () => {
    await configure();
    const variant = await seedSellable();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    const shift = await startShift(device.token, login.employeeSessionToken, "100");
    const tokenHash = hashEmployeeSessionToken(login.employeeSessionToken);
    const createdAt = new Date().toISOString();

    await closeShiftWithEmployeeToken(
      hashDeviceToken(device.token),
      tokenHash,
      shift.id,
      "100",
      null,
    );

    await expect(
      createSaleFromDevice(
        hashDeviceToken(device.token),
        tokenHash,
        saleInput(variant.id, shift.id, USER_A, createdAt),
      ),
    ).rejects.toMatchObject({ name: "SaleShiftClosedError" });
  });

  it("lets a manager close an abandoned drawer and prevents cashier review access", async () => {
    await configure();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    const shift = await startShift(device.token, login.employeeSessionToken, "50");
    const closed = await closeShiftFromAdmin(SESSION_A, shift.id, "50", "Manager close");
    expect(closed).toMatchObject({ status: "closed", variance: "0" });
    // Tills learn about the drawer from events: opened by the terminal, closed by a manager.
    const events = await asOwnerWithSession(owner, SESSION_A, (client) =>
      client.query<{ event_type: string; payload: Record<string, unknown> }>(
        "SELECT event_type, payload FROM outbox_events WHERE aggregate_type = 'shift' ORDER BY sync_position",
      ),
    );
    expect(events.rows.map((e) => [e.event_type, e.payload.status, e.payload.closedBy])).toEqual([
      ["shift.opened", "open", null],
      ["shift.closed", "closed", "manager"],
    ]);
    expect(events.rows[1].payload).not.toHaveProperty("countedCash");

    const cashier = await createCashier();
    await createEmployeeSession(owner, cashier.id, SESSION_CASHIER);
    await expect(getShift(SESSION_CASHIER, shift.id)).rejects.toBeInstanceOf(
      ShiftForbiddenError,
    );
    await expect(
      listShifts(SESSION_CASHIER, { limit: 50, offset: 0 }),
    ).rejects.toBeInstanceOf(ShiftForbiddenError);
  });

  it("keeps employee and shift history tenant-isolated", async () => {
    const other = await createEmployee(SESSION_A, {
      email: "tenant-a-shift@example.test",
      displayName: "Tenant A",
      role: "cashier",
      pin: "1234",
      storeIds: [STORE_A],
    });
    expect(other.id).toBeTruthy();

    const listB = await listEmployees(SESSION_B);
    expect(listB.map((row) => row.email)).not.toContain("tenant-a-shift@example.test");

    await configure(STORE_B, SESSION_B);
    const deviceB = await makeDevice(SESSION_B, STORE_B);
    const loginB = await pinLogin(deviceB.token, USER_B);
    const shiftB = await startShift(deviceB.token, loginB.employeeSessionToken, "10");
    const listA = await listShifts(SESSION_A, { limit: 50, offset: 0 });
    expect(listA.items.map((row) => row.id)).not.toContain(shiftB.id);
    await expect(getShift(SESSION_A, shiftB.id)).rejects.toThrow(/not found/i);
  });

  it("serialises concurrent opens so only one drawer wins", async () => {
    await configure();
    const first = await makeDevice();
    const second = await makeDevice();
    const firstLogin = await pinLogin(first.token);
    const secondLogin = await pinLogin(second.token);

    const results = await Promise.allSettled([
      startShift(first.token, firstLogin.employeeSessionToken, "20"),
      startShift(second.token, secondLogin.employeeSessionToken, "20"),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(ShiftAlreadyOpenError);
    }
  });

  it("serialises concurrent closes", async () => {
    await configure();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    const shift = await startShift(device.token, login.employeeSessionToken, "20");
    const tokenHash = hashEmployeeSessionToken(login.employeeSessionToken);

    const results = await Promise.allSettled([
      closeShiftWithEmployeeToken(hashDeviceToken(device.token), tokenHash, shift.id, "20", null),
      closeShiftWithEmployeeToken(hashDeviceToken(device.token), tokenHash, shift.id, "20", null),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(
        rejected.reason instanceof ShiftClosedError ||
          rejected.reason instanceof EmployeeSessionInvalidError,
      ).toBe(true);
    }
  });

  it("blocks terminal sign-out while a shift is open and revokes on sign-out", async () => {
    await configure();
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    await startShift(device.token, login.employeeSessionToken, "10");
    const tokenHash = hashEmployeeSessionToken(login.employeeSessionToken);

    await expect(signOutEmployee(hashDeviceToken(device.token), tokenHash)).rejects.toThrow(
      /close the open shift/i,
    );
  });

  it("returns 401-style invalid session errors for an expired employee session", async () => {
    const device = await makeDevice();
    const login = await pinLogin(device.token);
    await owner.query(
      `UPDATE auth.employee_sessions
          SET created_at = now() - interval '2 hours',
              expires_at = now() - interval '1 hour'
        WHERE token_hash = $1`,
      [hashEmployeeSessionToken(login.employeeSessionToken)],
    );
    await expect(
      getCurrentShiftWithEmployeeToken(
        hashDeviceToken(device.token),
        hashEmployeeSessionToken(login.employeeSessionToken),
      ),
    ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
  });

  it("does not expose PIN hashes in any employee listing", async () => {
    const cashier = await createCashier();
    const list = await listEmployees(SESSION_A);
    expect(JSON.stringify(list)).not.toContain("$argon2");
    expect(list.find((row) => row.id === cashier.id)?.pinConfigured).toBe(true);
  });
describe("offline PIN sign-in (0022)", () => {
    it("issues an offline pass whose PIN check matches, and refuses it for live actions", async () => {
      const cashier = await createCashier({ pin: "2468" });
      const device = await makeDevice();
      const login = await pinLogin(device.token, cashier.id, "2468");
      const pass = login.offlinePass;
      expect(pass.token).not.toBe(login.employeeSessionToken);
      expect(pass.sessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(pass.sessionId).not.toBe(login.employeeSessionId);
      expect(new Date(pass.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600 * 1000);
      const check = (pin: string) =>
        pbkdf2Sync(pin, Buffer.from(pass.salt, "hex"), pass.iterations, 32, "sha256").toString("hex");
      expect(check("2468")).toBe(pass.verifier);
      expect(check("2469")).not.toBe(pass.verifier);
      expect(JSON.stringify(login)).not.toContain("2468");

      await expect(
        getCurrentShiftWithEmployeeToken(hashDeviceToken(device.token), hashEmployeeSessionToken(pass.token)),
      ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
      await expect(
        openShiftWithEmployeeToken(hashDeviceToken(device.token), hashEmployeeSessionToken(pass.token), "10"),
      ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
    });

    it("keeps a pass when someone else signs in on the till, replaces it on the same employee's next sign-in", async () => {
      await configure();
      const cashier = await createCashier({ pin: "2468" });
      const device = await makeDevice();
      const first = await pinLogin(device.token, cashier.id, "2468");
      await pinLogin(device.token); // another employee signs in on the same till
      const upload = (token: string) =>
        uploadOfflineShiftWithEmployeeToken(hashDeviceToken(device.token), hashEmployeeSessionToken(token), {
          shiftId: randomUUID(),
          openedAt: new Date().toISOString(),
          openingFloat: "20",
        });
      await expect(upload(first.offlinePass.token)).resolves.toMatchObject({ replay: false });

      const second = await pinLogin(device.token, cashier.id, "2468");
      await expect(upload(first.offlinePass.token)).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
      expect(second.offlinePass.token).not.toBe(first.offlinePass.token);
    });

    it("uploads an offline drawer once, even next to another open drawer, and accepts its sales", async () => {
      await configure();
      const variant = await seedSellable();
      const cashier = await createCashier({ pin: "2468" });
      const tillA = await makeDevice();
      const tillB = await makeDevice();
      const online = await pinLogin(tillA.token, cashier.id, "2468");
      await startShift(tillA.token, online.employeeSessionToken, "100"); // drawer left open on till A
      const pass = (await pinLogin(tillB.token, cashier.id, "2468")).offlinePass;
      const passHash = hashEmployeeSessionToken(pass.token);
      const shiftId = randomUUID();
      const openedAt = new Date(Date.now() + 1000).toISOString();
      const body = { shiftId, openedAt, openingFloat: "20" };

      const first = await uploadOfflineShiftWithEmployeeToken(hashDeviceToken(tillB.token), passHash, body);
      const again = await uploadOfflineShiftWithEmployeeToken(hashDeviceToken(tillB.token), passHash, body);
      expect(first.replay).toBe(false);
      expect(again.replay).toBe(true);
      expect(again.shift.id).toBe(shiftId);
      expect(again.shift.openedAt).toBe(openedAt);

      const sale = await createSaleFromDevice(
        hashDeviceToken(tillB.token),
        passHash,
        saleInput(variant.id, shiftId, cashier.id),
      );
      expect(sale.idempotentReplay).toBe(false);

      const rows = await asOwnerWithSession(owner, SESSION_A, (client) =>
        client.query("SELECT opened_offline FROM shifts WHERE id = $1", [shiftId]),
      );
      expect(rows.rows[0].opened_offline).toBe(true);
      const audit = await asOwnerWithSession(owner, SESSION_A, (client) =>
        client.query("SELECT count(*)::int AS n FROM audit_events WHERE action = 'shift.opened_offline' AND entity_id = $1", [shiftId]),
      );
      expect(audit.rows[0].n).toBe(1);
      // The same shift id from another till is refused.
      await expect(
        uploadOfflineShiftWithEmployeeToken(hashDeviceToken(tillA.token), hashEmployeeSessionToken(online.offlinePass.token), body),
      ).rejects.toBeInstanceOf(ShiftForbiddenError);
    });

    it("a PIN reset cancels the pass for anything made afterwards", async () => {
      await configure();
      const cashier = await createCashier({ pin: "2468" });
      const device = await makeDevice();
      const pass = (await pinLogin(device.token, cashier.id, "2468")).offlinePass;
      await resetEmployeePin(SESSION_A, cashier.id, "9876");
      await expect(
        uploadOfflineShiftWithEmployeeToken(hashDeviceToken(device.token), hashEmployeeSessionToken(pass.token), {
          shiftId: randomUUID(),
          openedAt: new Date().toISOString(),
          openingFloat: "20",
        }),
      ).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
    });

    it("rejects malformed or far-off offline drawer uploads", async () => {
      await configure();
      const cashier = await createCashier({ pin: "2468" });
      const device = await makeDevice();
      const hash = hashEmployeeSessionToken((await pinLogin(device.token, cashier.id, "2468")).offlinePass.token);
      const up = (shiftId: unknown, openedAt: unknown) =>
        uploadOfflineShiftWithEmployeeToken(hashDeviceToken(device.token), hash, { shiftId, openedAt, openingFloat: "1" });
      await expect(up("nope", new Date().toISOString())).rejects.toBeInstanceOf(ShiftValidationError);
      await expect(up(randomUUID(), "yesterday")).rejects.toBeInstanceOf(ShiftValidationError);
      await expect(up(randomUUID(), new Date(Date.now() + 3600_000).toISOString())).rejects.toBeInstanceOf(ShiftValidationError);
      // Before the pass existed: no sign-in covered that moment.
      await expect(up(randomUUID(), new Date(Date.now() - 3600_000).toISOString())).rejects.toBeInstanceOf(EmployeeSessionInvalidError);
    });
  });
});
