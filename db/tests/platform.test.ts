import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashPassword } from "../../src/auth/password";
import {
  AccountPendingError,
  AccountSuspendedError,
  login,
  requestAccount,
} from "../../src/auth/service";
import { closePool } from "../../src/db/client";
import {
  deviceAccountStatus,
  platformListTenants,
  platformResolveSession,
  platformRevokeSession,
  platformSetTenantStatus,
  resolveSession,
} from "../../src/db/auth-store";
import { platformSignIn } from "../../src/platform/session";
import { createOwnerPool, hasDatabaseConfig, seedBaseline } from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

suite("company approval and master login (0023)", () => {
  let owner: Pool;
  const adminEmail = `admin-${randomUUID()}@platform.test`;
  const adminPassword = "master-password-123";

  beforeAll(async () => {
    owner = createOwnerPool();
    await owner.query("INSERT INTO auth.platform_users (email, password_hash) VALUES ($1, $2)", [
      adminEmail,
      await hashPassword(adminPassword),
    ]);
  });

  beforeEach(async () => {
    await seedBaseline(owner);
  });

  afterAll(async () => {
    await owner.query("DELETE FROM auth.platform_sessions");
    await owner.query("DELETE FROM auth.platform_users WHERE email = $1", [adminEmail]);
    await owner.end();
    await closePool();
  });

  async function requestCompany() {
    const email = `emma-${randomUUID()}@cafe.test`;
    const password = "a-long-cafe-password";
    await requestAccount({
      email,
      password,
      tenantName: "Emma's Cafe",
      storeName: "High Street",
      contactName: "Emma",
      contactPhone: "+92 300 1234567",
      note: "Two tills, one shop.",
    });
    return { email, password };
  }

  it("a sign-up request waits for approval, then the owner can sign in", async () => {
    const { email, password } = await requestCompany();
    await expect(login(email, password)).rejects.toBeInstanceOf(AccountPendingError);

    const session = await platformSignIn(adminEmail, adminPassword);
    expect(session).toBeTruthy();
    const list = await platformListTenants(session!);
    expect(list[0]).toMatchObject({
      name: "Emma's Cafe",
      status: "pending",
      ownerEmail: email,
      contactName: "Emma",
      contactPhone: "+92 300 1234567",
      signupNote: "Two tills, one shop.",
    });
    const tenantId = list[0].tenantId;

    // The request created the store but left no usable session behind.
    const live = await owner.query(
      "SELECT count(*)::int AS n FROM auth.sessions WHERE tenant_id = $1 AND revoked_at IS NULL",
      [tenantId],
    );
    expect(live.rows[0].n).toBe(0);

    await platformSetTenantStatus(session!, tenantId, "active");
    const tokens = await login(email, password);
    expect(await resolveSession(tokens.sessionId)).not.toBeNull();

    const events = await owner.query(
      "SELECT from_status, to_status FROM auth.platform_events WHERE tenant_id = $1",
      [tenantId],
    );
    expect(events.rows).toEqual([{ from_status: "pending", to_status: "active" }]);
  });

  it("pausing a company stops its web sessions and tills until it is resumed", async () => {
    const { email, password } = await requestCompany();
    const session = (await platformSignIn(adminEmail, adminPassword))!;
    const tenantId = (await platformListTenants(session))[0].tenantId;
    await platformSetTenantStatus(session, tenantId, "active");
    const tokens = await login(email, password);

    const tokenHash = "a".repeat(64);
    const store = await owner.query("SELECT store_id FROM auth.employee_stores WHERE tenant_id = $1", [
      tenantId,
    ]);
    await owner.query(
      "INSERT INTO auth.devices (tenant_id, store_id, name, token_hash, expires_at) VALUES ($1, $2, 'Till', $3, now() + interval '1 day')",
      [tenantId, store.rows[0].store_id, tokenHash],
    );
    const device = () => owner.query("SELECT * FROM auth.resolve_device($1)", [tokenHash]);
    expect((await device()).rowCount).toBe(1);
    expect(await deviceAccountStatus(tokenHash)).toBe("active");
    expect(await deviceAccountStatus("b".repeat(64))).toBeNull();

    await platformSetTenantStatus(session, tenantId, "suspended");
    expect(await deviceAccountStatus(tokenHash)).toBe("paused");
    expect(await resolveSession(tokens.sessionId)).toBeNull();
    expect((await device()).rowCount).toBe(0);
    await expect(login(email, password)).rejects.toBeInstanceOf(AccountSuspendedError);

    await platformSetTenantStatus(session, tenantId, "active");
    expect(await resolveSession(tokens.sessionId)).not.toBeNull();
    expect((await device()).rowCount).toBe(1);
  });

  it("refuses bad moves, wrong passwords and signed-out sessions", async () => {
    await requestCompany();
    expect(await platformSignIn(adminEmail, "wrong-password-123")).toBeNull();

    const session = (await platformSignIn(adminEmail, adminPassword))!;
    const tenantId = (await platformListTenants(session))[0].tenantId;
    await expect(platformSetTenantStatus(session, tenantId, "suspended")).rejects.toThrow(
      "INVALID_STATUS_CHANGE",
    );

    await platformRevokeSession(session);
    expect(await platformResolveSession(session)).toBeNull();
    await expect(platformListTenants(session)).rejects.toThrow("AUTH_REQUIRED");
    await expect(platformSetTenantStatus(randomUUID(), tenantId, "active")).rejects.toThrow(
      "AUTH_REQUIRED",
    );
  });

  it("existing companies stay active", async () => {
    const rows = await owner.query("SELECT DISTINCT status FROM tenants");
    expect(rows.rows).toEqual([{ status: "active" }]);
  });
});
