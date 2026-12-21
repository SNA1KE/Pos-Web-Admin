import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SignJWT } from "jose";
import { sql, type SQL } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { principalFromToken } from "../../src/auth/principal";
import {
  __poolSnapshot,
  closePool,
  SessionInvalidError,
  TenantContextError,
  withSession,
  type Db,
} from "../../src/db/client";
import {
  asOwnerWithSession,
  createAppPool,
  createOwnerPool,
  expectPgError,
  hasDatabaseConfig,
  seedBaseline,
  SESSION_A,
  SESSION_B,
  STORE_B,
  TENANT_A,
  TENANT_B,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

/** Reads a single numeric column alias `n` from any statement. */
async function scalar(db: Db, query: SQL): Promise<number> {
  const result = await db.execute(query);
  const rows = result.rows as Array<Record<string, unknown>>;
  return Number(rows[0]?.n);
}

async function expectAnyError(action: () => Promise<unknown>): Promise<void> {
  await expect(action()).rejects.toThrow();
}

suite("Phase 1 database foundation", () => {
  let app: Pool;
  let owner: Pool;
  let sessionA: string;
  let sessionB: string;

  beforeAll(() => {
    app = createAppPool(1);
    owner = createOwnerPool(2);
  });

  afterAll(async () => {
    await closePool();
    await app?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    const seeded = await seedBaseline(owner);
    sessionA = seeded.sessionA;
    sessionB = seeded.sessionB;
  });

  // -------------------------------------------------------------------------
  // Guards. If any of these fail, every other result is meaningless.
  // -------------------------------------------------------------------------
  describe("G — guards", () => {
    it("G1: pos_app has no elevated attributes and is not a member of the migration role", async () => {
      const role = await owner.query<{
        rolsuper: boolean;
        rolbypassrls: boolean;
        rolcreatedb: boolean;
        rolcreaterole: boolean;
      }>("SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'pos_app'");

      expect(role.rowCount).toBe(1);
      expect(role.rows[0]).toEqual({
        rolsuper: false,
        rolbypassrls: false,
        rolcreatedb: false,
        rolcreaterole: false,
      });

      const membership = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n
           FROM pg_auth_members m
           JOIN pg_roles r ON r.oid = m.member
          WHERE r.rolname = 'pos_app'`,
      );
      expect(membership.rows[0].n).toBe(0);
    });

    it("G2: pos_app does not own the tenant tables", async () => {
      const owners = await owner.query<{ tablename: string; tableowner: string }>(
        "SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('tenants','stores') ORDER BY tablename",
      );
      expect(owners.rows).toHaveLength(2);
      for (const row of owners.rows) {
        expect(row.tableowner).not.toBe("pos_app");
      }
    });

    it("G3: RLS is enabled on both tables and FORCEd on the tenant-owned table", async () => {
      const rows = await owner.query<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname IN ('tenants','stores')`,
      );

      const byName = Object.fromEntries(rows.rows.map((r) => [r.relname, r]));
      expect(byName.tenants.relrowsecurity).toBe(true);
      expect(byName.stores.relrowsecurity).toBe(true);
      expect(byName.stores.relforcerowsecurity).toBe(true);
    });

    it("G4: the expected policies exist", async () => {
      const rows = await owner.query<{ tablename: string; policyname: string }>(
        "SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' ORDER BY policyname",
      );
      expect(rows.rows).toEqual([
        { tablename: "support_sessions", policyname: "support_sessions_deny_app" },
        { tablename: "support_users", policyname: "support_users_deny_app" },
        { tablename: "audit_events", policyname: "tenant_isolation_audit_events" },
        { tablename: "commission_records", policyname: "tenant_isolation_commission_records" },
        { tablename: "commission_rules", policyname: "tenant_isolation_commission_rules" },
        { tablename: "customers", policyname: "tenant_isolation_customers" },
        {
          tablename: "inventory_adjustments",
          policyname: "tenant_isolation_inventory_adjustments",
        },
        { tablename: "inventory_balances", policyname: "tenant_isolation_inventory_balances" },
        { tablename: "inventory_movements", policyname: "tenant_isolation_inventory_movements" },
        { tablename: "inventory_transfers", policyname: "tenant_isolation_inventory_transfers" },
        { tablename: "outbox_events", policyname: "tenant_isolation_outbox_events" },
        { tablename: "product_variants", policyname: "tenant_isolation_product_variants" },
        { tablename: "products", policyname: "tenant_isolation_products" },
        { tablename: "refunds", policyname: "tenant_isolation_refunds" },
        { tablename: "sale_lines", policyname: "tenant_isolation_sale_lines" },
        { tablename: "sale_tenders", policyname: "tenant_isolation_sale_tenders" },
        { tablename: "sales", policyname: "tenant_isolation_sales" },
        {
          tablename: "sales_return_lines",
          policyname: "tenant_isolation_sales_return_lines",
        },
        { tablename: "sales_returns", policyname: "tenant_isolation_sales_returns" },
        { tablename: "shift_events", policyname: "tenant_isolation_shift_events" },
        { tablename: "shifts", policyname: "tenant_isolation_shifts" },
        {
          tablename: "store_checkout_settings",
          policyname: "tenant_isolation_store_checkout_settings",
        },
        { tablename: "store_settings", policyname: "tenant_isolation_store_settings" },
        { tablename: "stores", policyname: "tenant_isolation_stores" },
        { tablename: "sync_counters", policyname: "tenant_isolation_sync_counters" },
        { tablename: "tip_records", policyname: "tenant_isolation_tip_records" },
        { tablename: "tenants", policyname: "tenant_self_select" },
      ]);
    });

    it("G5: no table in public is left without RLS", async () => {
      const rows = await owner.query<{ relname: string }>(
        `SELECT c.relname
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
          ORDER BY c.relname`,
      );
      expect(rows.rows).toEqual([]);
    });

    it("G6: every table carrying tenant_id has FORCEd RLS", async () => {
      const rows = await owner.query<{ relname: string }>(
        `SELECT c.relname
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relkind = 'r'
            AND EXISTS (
              SELECT 1 FROM pg_attribute a
               WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND a.attnum > 0 AND NOT a.attisdropped
            )
            AND NOT c.relforcerowsecurity
          ORDER BY c.relname`,
      );
      expect(rows.rows).toEqual([]);
    });

    it("G7: applied migrations match the drizzle journal", async () => {
      const journal = JSON.parse(
        readFileSync(join(process.cwd(), "drizzle", "meta", "_journal.json"), "utf8"),
      ) as { entries: unknown[] };

      const applied = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations",
      );

      expect(applied.rows[0].n).toBe(journal.entries.length);
    });

    it("G8: the table owner is also subject to RLS (FORCE actually applies)", async () => {
      // Prove the rows exist by reading them WITH a resolvable session context.
      const withContext = await asOwnerWithSession(owner, SESSION_A, async (client) => {
        const result = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM stores");
        return result.rows[0].n;
      });
      expect(withContext).toBe(1);

      // The same owner connection, with no session set, must see nothing.
      const withoutContext = await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM stores");
      expect(withoutContext.rows[0].n).toBe(0);
    });

    it("G9: no non-primary unique index on a tenant-owned table omits tenant_id", async () => {
      // Exception: sale_number is a deliberate GLOBAL sequence (human-facing receipt
      // number), so its uniqueness is intentionally not tenant-scoped.
      const rows = await owner.query<{ index_name: string }>(
        `SELECT i.indexrelid::regclass::text AS index_name
           FROM pg_index i
           JOIN pg_class t ON t.oid = i.indrelid
           JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'public'
            AND i.indisunique
            AND NOT i.indisprimary
            AND i.indexrelid::regclass::text <> 'sales_sale_number_unique'
            AND EXISTS (
              SELECT 1 FROM pg_attribute a
               WHERE a.attrelid = t.oid AND a.attname = 'tenant_id' AND a.attnum > 0
            )
            AND NOT EXISTS (
              SELECT 1 FROM pg_attribute a
               WHERE a.attrelid = t.oid AND a.attname = 'tenant_id' AND a.attnum = ANY (i.indkey)
            )`,
      );
      expect(rows.rows).toEqual([]);
    });

    it("G10: pos_app has no table privileges on the auth schema", async () => {
      // USAGE is granted so schema-qualified functions can be called. Any table
      // privilege would let the app role enumerate live sessions and self-issue a
      // tenant context, so this is a security boundary, not a style check.
      const usage = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n
           FROM pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) acl
          WHERE n.nspname = 'auth'
            AND acl.grantee = 'pos_app'::regrole
            AND acl.privilege_type = 'USAGE'`,
      );
      expect(usage.rows[0].n).toBe(1);

      const tablePrivileges = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n
           FROM information_schema.role_table_grants
          WHERE grantee = 'pos_app' AND table_schema = 'auth'`,
      );
      expect(tablePrivileges.rows[0].n).toBe(0);

      const columnPrivileges = await owner.query<{ n: number }>(
        `SELECT count(*)::int AS n
           FROM information_schema.column_privileges
          WHERE grantee = 'pos_app' AND table_schema = 'auth'`,
      );
      expect(columnPrivileges.rows[0].n).toBe(0);
    });

    it("G11: auth tables have RLS enabled as defence in depth", async () => {
      const rows = await owner.query<{ relname: string }>(
        `SELECT c.relname
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'auth' AND c.relkind = 'r' AND NOT c.relrowsecurity
          ORDER BY c.relname`,
      );
      expect(rows.rows).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Context establishment through the approved path
  // -------------------------------------------------------------------------
  describe("C — context establishment", () => {
    it("C1: a missing session is rejected without acquiring a connection", async () => {
      const before = __poolSnapshot().acquisitions;

      await expect(withSession("", async () => 1)).rejects.toBeInstanceOf(SessionInvalidError);
      await expect(
        withSession(undefined as unknown as string, async () => 1),
      ).rejects.toBeInstanceOf(SessionInvalidError);

      expect(__poolSnapshot().acquisitions).toBe(before);
    });

    it("C2: a malformed session is rejected without acquiring a connection", async () => {
      const before = __poolSnapshot().acquisitions;

      await expect(withSession("not-a-uuid", async () => 1)).rejects.toBeInstanceOf(
        SessionInvalidError,
      );
      await expect(
        withSession("11111111-1111-4111-8111-11111111111Z", async () => 1),
      ).rejects.toBeInstanceOf(SessionInvalidError);

      expect(__poolSnapshot().acquisitions).toBe(before);
    });

    it("C3: tenant and role claims supplied by the client are ignored", async () => {
      // Sign a token with the server's key but with a *tampered* tenant/role claim.
      // The resolver must take the tenant from the session row, not the claim.
      const secret = new TextEncoder().encode(process.env.AUTH_JWT_SECRET);
      const forged = await new SignJWT({ sid: sessionA, tid: TENANT_B, role: "manager" })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(sessionA)
        .setIssuer("pos-web-admin")
        .setAudience("pos-api")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(secret);

      const principal = await principalFromToken(forged);

      expect(principal?.tenantId).toBe(TENANT_A);
      expect(principal?.role).toBe("owner");
    });

    it("C4: invalid authentication is rejected before any database work", async () => {
      const before = __poolSnapshot().acquisitions;

      await expect(principalFromToken(null)).resolves.toBeNull();
      await expect(principalFromToken("")).resolves.toBeNull();
      await expect(principalFromToken("not-a-jwt")).resolves.toBeNull();
      await expect(principalFromToken("a.b.c")).resolves.toBeNull();

      expect(__poolSnapshot().acquisitions).toBe(before);
    });

    it("C5: a nested call for the same session reuses the transaction", async () => {
      await withSession(sessionA, async (db) => {
        const before = __poolSnapshot().acquisitions;
        const outerPid = await scalar(db, sql`select pg_backend_pid()::int as n`);

        const innerPid = await withSession(sessionA, async (inner) =>
          scalar(inner, sql`select pg_backend_pid()::int as n`),
        );

        expect(__poolSnapshot().acquisitions).toBe(before);
        expect(innerPid).toBe(outerPid);
      });
    });

    it("C6: a nested call for a different session is refused", async () => {
      await withSession(sessionA, async () => {
        await expect(withSession(sessionB, async () => 1)).rejects.toBeInstanceOf(
          TenantContextError,
        );
      });
    });

    it("C7: a reused pooled connection does not leak the previous session", async () => {
      const pidA = await withSession(sessionA, async (db) =>
        scalar(db, sql`select pg_backend_pid()::int as n`),
      );
      const pidB = await withSession(sessionB, async (db) =>
        scalar(db, sql`select pg_backend_pid()::int as n`),
      );

      // Same physical connection (pool max = 1), different sessions, both correct.
      expect(pidB).toBe(pidA);

      // withSession() asserts the setting is cleared after COMMIT; assert the
      // observable consequence: a fresh checkout sees nothing.
      const anonymous = await app.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM stores WHERE tenant_id = $1",
        [TENANT_A],
      );
      expect(anonymous.rows[0].n).toBe(0);
    });

    it("C8: the context is verifiable inside the transaction", async () => {
      const active = await withSession(sessionA, async (db) =>
        scalar(db, sql`select (pos.current_tenant_id() = ${TENANT_A}::uuid)::int as n`),
      );
      expect(active).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Isolation
  // -------------------------------------------------------------------------
  describe("I — isolation", () => {
    it("I1: a tenant sees only its own rows", async () => {
      const seen = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores`),
      );
      expect(seen).toBe(1);
    });

    it("I2: querying another tenant explicitly returns nothing", async () => {
      const seen = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores where tenant_id = ${TENANT_B}::uuid`),
      );
      expect(seen).toBe(0);
    });

    it("I3: inserting a row for another tenant is denied", async () => {
      await expectPgError(
        () =>
          withSession(sessionA, async (db) =>
            db.execute(sql`insert into stores (tenant_id, name) values (${TENANT_B}::uuid, 'smuggled')`),
          ),
        "42501",
      );
    });

    it("I4: updating another tenant's rows affects nothing", async () => {
      const affected = await withSession(sessionA, async (db) => {
        const result = await db.execute(sql`update stores set name = 'pwned' where tenant_id = ${TENANT_B}::uuid`);
        return result.rowCount;
      });
      expect(affected).toBe(0);

      const name = await asOwnerWithSession(owner, SESSION_B, async (client) => {
        const r = await client.query<{ name: string }>("SELECT name FROM stores WHERE id = $1", [STORE_B]);
        return r.rows[0]?.name;
      });
      expect(name).toBe("Store B1");
    });

    it("I5: an upsert cannot modify another tenant's row", async () => {
      // The conflict lives on the primary key, which index checks can see even when
      // RLS hides the row. Whatever PostgreSQL does here, the victim row must not change
      // and the attacker must not gain a row.
      await withSession(sessionA, async (db) => {
        try {
          await db.execute(
            sql`insert into stores (id, tenant_id, name) values (${STORE_B}::uuid, ${TENANT_A}::uuid, 'pwned')
                on conflict (id) do update set name = 'pwned'`,
          );
        } catch {
          // Rejection is an acceptable outcome; the assertions below are what matter.
        }
      });

      const victim = await asOwnerWithSession(owner, SESSION_B, async (client) => {
        const r = await client.query<{ name: string }>("SELECT name FROM stores WHERE id = $1", [STORE_B]);
        return r.rows[0]?.name ?? null;
      });

      expect(victim).toBe("Store B1");

      const attackerRows = await asOwnerWithSession(owner, SESSION_A, async (client) => {
        const r = await client.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM stores WHERE id = $1",
          [STORE_B],
        );
        return r.rows[0].n;
      });
      expect(attackerRows).toBe(0);
    });

    it("I6: INSERT ... SELECT from another tenant inserts nothing", async () => {
      await withSession(sessionA, async (db) => {
        await db.execute(
          sql`insert into stores (tenant_id, name)
              select ${TENANT_A}::uuid, name from stores where tenant_id = ${TENANT_B}::uuid`,
        );
      });

      // Count each tenant through the tenant path; a total of 2 proves no row was
      // created for either tenant.
      const countA = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores`),
      );
      const countB = await withSession(sessionB, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores`),
      );
      expect(countA + countB).toBe(2);
    });

    it("I7: missing context reads nothing and cannot write", async () => {
      const read = await app.query<{ n: number }>("SELECT count(*)::int AS n FROM stores");
      expect(read.rows[0].n).toBe(0);

      await expectPgError(
        () => app.query("INSERT INTO stores (tenant_id, name) VALUES ($1, 'orphan')", [TENANT_A]),
        "42501",
      );
    });

    it("I8: empty context reads nothing without raising a cast error", async () => {
      const client = await app.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.session_id', '', true)");
        const read = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM stores");
        expect(read.rows[0].n).toBe(0);
        const current = await client.query<{ v: string | null }>(
          "SELECT pos.current_tenant_id()::text AS v",
        );
        expect(current.rows[0].v).toBeNull();
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    });

    it("I9: malformed context fails closed without a 22P02", async () => {
      const client = await app.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.session_id', 'not-a-uuid', true)");
        const read = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM stores");
        expect(read.rows[0].n).toBe(0);
        const current = await client.query<{ v: string | null }>(
          "SELECT pos.current_tenant_id()::text AS v",
        );
        expect(current.rows[0].v).toBeNull();
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    });

    it("I10: soft-deleted rows stay isolated and visible to their own tenant", async () => {
      await asOwnerWithSession(owner, SESSION_B, (client) =>
        client.query("UPDATE stores SET deleted_at = now() WHERE id = $1", [STORE_B]),
      );

      const seenByA = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores where id = ${STORE_B}::uuid`),
      );
      expect(seenByA).toBe(0);

      const seenByB = await withSession(sessionB, async (db) =>
        scalar(db, sql`select count(*)::int as n from stores where id = ${STORE_B}::uuid`),
      );
      expect(seenByB).toBe(1);
    });

    it("I11: the tenant root exposes only the caller's own row", async () => {
      const visible = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from tenants`),
      );
      expect(visible).toBe(1);

      const own = await withSession(sessionA, async (db) =>
        scalar(db, sql`select count(*)::int as n from tenants where id = ${TENANT_A}::uuid`),
      );
      expect(own).toBe(1);
    });

    it("I12: naming a tenant in the legacy GUC no longer grants access", async () => {
      // Regression guard for the Tier 1 -> Tier 2 change. If this ever passes, the
      // deployment has silently downgraded to "any caller may name any tenant".
      const client = await app.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_B]);

        const read = await client.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM stores WHERE tenant_id = $1",
          [TENANT_B],
        );
        expect(read.rows[0].n).toBe(0);

        const current = await client.query<{ v: string | null }>(
          "SELECT pos.current_tenant_id()::text AS v",
        );
        expect(current.rows[0].v).toBeNull();

        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    });
  });

  // -------------------------------------------------------------------------
  // Privileges
  // -------------------------------------------------------------------------
  describe("P — privileges", () => {
    it("P1: pos_app cannot DELETE (soft delete is enforced by privilege)", async () => {
      await expectPgError(
        () => app.query("DELETE FROM stores WHERE tenant_id = $1", [TENANT_A]),
        "42501",
      );
    });

    it("P1b: catalog/inventory tables grant no DELETE, and ledgers are append-only", async () => {
      for (const table of [
        "products",
        "product_variants",
        "sync_counters",
        "outbox_events",
        "inventory_adjustments",
        "inventory_movements",
        "inventory_transfers",
      ]) {
        await expectPgError(() => app.query(`DELETE FROM ${table}`), "42501");
      }

      // Emitted events and stock movements must not be rewritable either.
      await expectPgError(() => app.query("UPDATE outbox_events SET event_type = 'tampered'"), "42501");
      await expectPgError(
        () => app.query("UPDATE inventory_movements SET reason = 'tampered'"),
        "42501",
      );
      await expectPgError(
        () => app.query("UPDATE inventory_adjustments SET reason = 'tampered'"),
        "42501",
      );
    });

    it("P2: pos_app cannot TRUNCATE", async () => {
      await expectPgError(() => app.query("TRUNCATE TABLE stores"), "42501");
    });

    it("P3: pos_app cannot perform DDL, including disabling RLS", async () => {
      await expectPgError(() => app.query("CREATE TABLE public.sneaky (id int)"), "42501");
      await expectPgError(() => app.query("ALTER TABLE stores DISABLE ROW LEVEL SECURITY"), "42501");
      await expectPgError(() => app.query("DROP TABLE stores"), "42501");
    });

    it("P4: pos_app cannot read the migration journal table", async () => {
      await expectPgError(() => app.query("SELECT * FROM drizzle.__drizzle_migrations"), "42501");
    });

    it("P5: pos_app cannot escalate to the migration role", async () => {
      await expectAnyError(() => app.query("SET ROLE pos_migrator"));
    });

    it("P6: pos_app cannot write to the tenant root", async () => {
      await expectPgError(
        () => app.query("INSERT INTO tenants (name) VALUES ('rogue')"),
        "42501",
      );
    });
  });

  // -------------------------------------------------------------------------
  // Migration state
  // -------------------------------------------------------------------------
  describe("M — migration state", () => {
    // The task matrix calls this M1 (fresh-migrate object inventory). M2-M5 of that
    // matrix are scripted runs (repeat migrate, dual reset, rollback, reset guard),
    // not part of this suite.
    it("M1a: the schema contains exactly the expected objects", async () => {
      const tables = await owner.query<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname`,
      );
      expect(tables.rows.map((r) => r.relname)).toEqual([
        "audit_events",
        "commission_records",
        "commission_rules",
        "customers",
        "inventory_adjustments",
        "inventory_balances",
        "inventory_movements",
        "inventory_transfers",
        "outbox_events",
        "product_variants",
        "products",
        "refunds",
        "sale_lines",
        "sale_tenders",
        "sales",
        "sales_return_lines",
        "sales_returns",
        "shift_events",
        "shifts",
        "store_checkout_settings",
        "store_settings",
        "stores",
        "support_sessions",
        "support_users",
        "sync_counters",
        "tenants",
        "tip_records",
      ]);

      const fn = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'pos' AND p.proname = 'current_tenant_id'",
      );
      expect(fn.rows[0].n).toBe(1);

      const index = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'stores_tenant_id_idx'",
      );
      expect(index.rows[0].n).toBe(1);

      const fk = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_constraint WHERE contype = 'f' AND conrelid = 'stores'::regclass",
      );
      expect(fk.rows[0].n).toBe(1);
    });

    it("M1b: the columns match the schema definition", async () => {
      const columns = await owner.query<{ column_name: string; is_nullable: string }>(
        `SELECT column_name, is_nullable FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'stores' ORDER BY ordinal_position`,
      );
      expect(columns.rows.map((r) => r.column_name)).toEqual([
        "id",
        "tenant_id",
        "name",
        "created_at",
        "updated_at",
        "deleted_at",
      ]);
      const tenantId = columns.rows.find((r) => r.column_name === "tenant_id");
      expect(tenantId?.is_nullable).toBe("NO");
    });
  });
});
