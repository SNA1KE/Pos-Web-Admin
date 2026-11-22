import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DeviceInvalidError, SessionInvalidError, closePool } from "../../src/db/client";
import {
  DeviceForbiddenError,
  DeviceNotFoundError,
  DeviceStoreNotFoundError,
  enrollDevice,
  listDevices,
  revokeDevice,
} from "../../src/devices/service";
import { hashDeviceToken } from "../../src/devices/tokens";
import { getCatalogChanges } from "../../src/sync/service";
import {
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

const CASHIER_USER = "12121212-1212-4212-8212-121212121212";
const CASHIER_SESSION = "13131313-1313-4313-8313-131313131313";

async function makeDevice(sessionId = SESSION_A, storeId = STORE_A, name = "Terminal A") {
  return enrollDevice(sessionId, { name, storeId });
}

suite("SYNC-01 device enrollment and authentication", () => {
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
    await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: `cashier-${randomUUID()}@example.test`,
      sessionId: CASHIER_SESSION,
      userId: CASHIER_USER,
      role: "cashier",
    });
  });

  it("enrolls a store-bound device and stores only the token hash", async () => {
    const enrolled = await makeDevice();

    expect(enrolled.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(enrolled.device.storeId).toBe(STORE_A);
    expect(enrolled.device.revokedAt).toBeNull();

    const row = (
      await owner.query<{ token_hash: string; tenant_id: string; store_id: string }>(
        "SELECT token_hash, tenant_id, store_id FROM auth.devices WHERE id = $1",
        [enrolled.device.id],
      )
    ).rows[0];

    expect(row.token_hash).toBe(hashDeviceToken(enrolled.token));
    expect(row.token_hash).not.toBe(enrolled.token);
    expect(row.tenant_id).toBe(TENANT_A);
    expect(row.store_id).toBe(STORE_A);
  });

  it("resolves a valid device credential to its store and tenant", async () => {
    const { token } = await makeDevice();
    const page = await getCatalogChanges(hashDeviceToken(token), { cursor: 0, limit: 10 });
    expect(page.storeId).toBe(STORE_A);
    expect(page.events).toEqual([]);
  });

  it("rejects a store that belongs to another tenant", async () => {
    await expect(makeDevice(SESSION_A, STORE_B)).rejects.toBeInstanceOf(
      DeviceStoreNotFoundError,
    );

    const count = (await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM auth.devices"))
      .rows[0].n;
    expect(count).toBe(0);
  });

  it("rejects a nonexistent store", async () => {
    await expect(makeDevice(SESSION_A, randomUUID())).rejects.toBeInstanceOf(
      DeviceStoreNotFoundError,
    );
  });

  it("rejects enrollment by a cashier", async () => {
    await expect(makeDevice(CASHIER_SESSION)).rejects.toBeInstanceOf(DeviceForbiddenError);
  });

  it("rejects enrollment with a revoked session", async () => {
    const userId = "14141414-1414-4414-8414-141414141414";
    const sessionId = "15151515-1515-4515-8515-151515151515";
    await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: `revoked-${randomUUID()}@example.test`,
      sessionId,
      userId,
      role: "owner",
      revoked: true,
    });

    await expect(makeDevice(sessionId)).rejects.toBeInstanceOf(SessionInvalidError);
  });

  it("lists only the caller's tenant devices", async () => {
    const a = await makeDevice(SESSION_A, STORE_A, "A terminal");
    const b = await makeDevice(SESSION_B, STORE_B, "B terminal");

    const listA = await listDevices(SESSION_A);
    const listB = await listDevices(SESSION_B);

    expect(listA.map((device) => device.id)).toEqual([a.device.id]);
    expect(listB.map((device) => device.id)).toEqual([b.device.id]);
  });

  it("revokes a credential and the next sync is rejected", async () => {
    const { device, token } = await makeDevice();
    const hash = hashDeviceToken(token);

    await expect(getCatalogChanges(hash, { cursor: 0, limit: 10 })).resolves.toBeTruthy();

    await revokeDevice(SESSION_A, device.id);

    await expect(getCatalogChanges(hash, { cursor: 0, limit: 10 })).rejects.toBeInstanceOf(
      DeviceInvalidError,
    );
    expect((await listDevices(SESSION_A))[0].revokedAt).not.toBeNull();

    // Revocation is idempotent.
    await expect(revokeDevice(SESSION_A, device.id)).resolves.toBeUndefined();
  });

  it("does not let one tenant revoke another tenant's device", async () => {
    const b = await makeDevice(SESSION_B, STORE_B, "B terminal");

    await expect(revokeDevice(SESSION_A, b.device.id)).rejects.toBeInstanceOf(
      DeviceNotFoundError,
    );

    const row = (
      await owner.query<{ revoked_at: Date | null }>(
        "SELECT revoked_at FROM auth.devices WHERE id = $1",
        [b.device.id],
      )
    ).rows[0];
    expect(row.revoked_at).toBeNull();
  });

  it("rejects an expired credential", async () => {
    const { device, token } = await makeDevice();

    await owner.query(
      "UPDATE auth.devices SET expires_at = now() - interval '1 second' WHERE id = $1",
      [device.id],
    );

    await expect(
      getCatalogChanges(hashDeviceToken(token), { cursor: 0, limit: 10 }),
    ).rejects.toBeInstanceOf(DeviceInvalidError);
  });

  it("rejects an unknown but well-formed token hash", async () => {
    const unknown = hashDeviceToken("A".repeat(43));
    await expect(getCatalogChanges(unknown, { cursor: 0, limit: 10 })).rejects.toBeInstanceOf(
      DeviceInvalidError,
    );
  });
});
