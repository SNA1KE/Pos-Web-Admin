import { randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createCustomer,
  getCustomerById,
  listCustomers,
  setCustomerArchived,
  updateCustomer,
} from "../../src/customers/service";
import { insertCustomerSchema } from "../../src/customers/validation";
import { closePool, withSession } from "../../src/db/client";
import {
  createOwnerPool,
  createSessionFor,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  TENANT_A,
} from "./helpers";

describe.skipIf(!hasDatabaseConfig)("customers", () => {
  let owner: Pool;
  beforeAll(() => {
    owner = createOwnerPool();
  });
  afterAll(async () => {
    await owner.end();
    await closePool();
  });
  beforeEach(async () => {
    await seedBaseline(owner);
  });

  const add = (raw: Record<string, string>, session = SESSION_A) =>
    withSession(session, (db, ctx) => createCustomer(db, insertCustomerSchema.parse(raw), ctx));
  const list = (search?: string, session = SESSION_A) =>
    withSession(session, (db, ctx) => listCustomers(db, ctx, { page: 1, pageSize: 20, search }));

  it("creates, searches and isolates by tenant", async () => {
    const ann = await add({ name: "Ann 50%", email: "ann@example.test", phone: "" });
    await add({ name: "Bob", phone: "555-000-1111" });
    expect(ann).toMatchObject({ tenantId: TENANT_A, phone: null, status: "active" });
    expect((await list()).total).toBe(2);
    expect((await list("50%")).customers.map((c) => c.name)).toEqual(["Ann 50%"]);
    expect((await list("000-11")).customers.map((c) => c.name)).toEqual(["Bob"]);
    expect((await list(undefined, SESSION_B)).total).toBe(0);
    await expect(
      withSession(SESSION_B, (db, ctx) => getCustomerById(db, ann.id, ctx)),
    ).rejects.toThrow(/not found/i);
  });

  it("rejects a duplicate that is not the first row, and frees it on archive", async () => {
    await add({ name: "First" });
    const ann = await add({ name: "Ann", email: "ann@example.test" });
    await expect(add({ name: "Ann 2", email: "ANN@example.test" })).rejects.toThrow(/already/);

    await withSession(SESSION_A, (db, ctx) => setCustomerArchived(db, ann.id, true, ctx));
    const replacement = await add({ name: "Ann 2", email: "ann@example.test" });
    const restore = () =>
      withSession(SESSION_A, (db, ctx) => setCustomerArchived(db, ann.id, false, ctx));
    await expect(restore()).rejects.toThrow(/already/);
    await withSession(SESSION_A, (db, ctx) =>
      updateCustomer(db, replacement.id, { email: null }, ctx),
    );
    expect(await restore()).toMatchObject({ status: "active", deletedAt: null });
  });

  it("only lets owners and managers make changes", async () => {
    const cashier = await createSessionFor(owner, {
      tenantId: TENANT_A,
      email: "cashier@example.test",
      sessionId: randomUUID(),
      userId: randomUUID(),
      role: "cashier",
    });
    await expect(add({ name: "Nope" }, cashier)).rejects.toThrow(/owner or manager/);
  });
});
