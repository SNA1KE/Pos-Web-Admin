import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { SignJWT } from "jose";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { principalFromToken } from "../../src/auth/principal";
import {
  EmailTakenError,
  InvalidCredentialsError,
  login,
  logout,
  logoutByRefreshToken,
  refresh,
  register,
} from "../../src/auth/service";
import {
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from "../../src/auth/tokens";
import { __poolSnapshot, closePool, SessionInvalidError, withSession } from "../../src/db/client";
import { getLoginRecord } from "../../src/db/auth-store";
import {
  asOwnerWithSession,
  createAppPool,
  createOwnerPool,
  expectPgError,
  hasDatabaseConfig,
  SESSION_A,
  seedBaseline,
  STORE_B,
  TENANT_A,
  TENANT_B,
} from "./helpers";

const suite = describe.skipIf(!hasDatabaseConfig);

function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID()}@example.test`;
}

suite("API-01 merchant authentication", () => {
  let app: Pool;
  let owner: Pool;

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
    await seedBaseline(owner);
  });

  // -------------------------------------------------------------------------
  // 1. Atomic onboarding
  // -------------------------------------------------------------------------
  describe("R — registration", () => {
    it("R1: registers tenant, store, owner user, membership, session and refresh token", async () => {
      const email = uniqueEmail("owner");
      const tokens = await register({
        email,
        password: "correct horse battery staple",
        tenantName: "Acme Retail",
        storeName: "Main Street",
      });

      expect(tokens.accessToken).toBeTruthy();
      expect(tokens.refreshToken).toBeTruthy();

      const state = await owner.query<{
        tenants: number;
        users: number;
        memberships: number;
        sessions: number;
        refresh_tokens: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM tenants) AS tenants,
           (SELECT count(*)::int FROM auth.users WHERE email = $1) AS users,
           (SELECT count(*)::int FROM auth.memberships m JOIN auth.users u ON u.id = m.user_id WHERE u.email = $1) AS memberships,
           (SELECT count(*)::int FROM auth.sessions s JOIN auth.users u ON u.id = s.user_id WHERE u.email = $1) AS sessions,
           (SELECT count(*)::int FROM auth.refresh_tokens t JOIN auth.sessions s ON s.id = t.session_id JOIN auth.users u ON u.id = s.user_id WHERE u.email = $1) AS refresh_tokens`,
        [email],
      );

      // 2 seed tenants + 1 new
      expect(state.rows[0].tenants).toBe(3);
      expect(state.rows[0].users).toBe(1);
      expect(state.rows[0].memberships).toBe(1);
      expect(state.rows[0].sessions).toBe(1);
      expect(state.rows[0].refresh_tokens).toBe(1);

      // The principal resolves to the freshly created tenant.
      const principal = await principalFromToken(tokens.accessToken);
      expect(principal).not.toBeNull();
      expect(principal?.role).toBe("owner");

      // The store belongs to the same tenant as the session. `stores` is FORCE RLS,
      // so read it back through the new session rather than as an uncontextualized
      // owner (which would correctly see nothing).
      const store = await asOwnerWithSession(owner, principal!.sessionId, (client) =>
        client.query<{ tenant_id: string }>(
          "SELECT tenant_id FROM stores WHERE name = 'Main Street'",
        ),
      );
      expect(store.rows[0].tenant_id).toBe(principal?.tenantId);
    });

    it("R2: a mid-function failure rolls back every created row", async () => {
      const email = uniqueEmail("rollback");
      const before = await owner.query<{ tenants: number; users: number }>(
        "SELECT (SELECT count(*)::int FROM tenants) AS tenants, (SELECT count(*)::int FROM auth.users) AS users",
      );

      // NULL store name violates NOT NULL *after* tenant, user, membership and
      // session rows were inserted. The whole statement must roll back.
      await expectPgError(
        () =>
          app.query(
            `SELECT * FROM auth.register_merchant($1, $2, $3, $4::text, now() + interval '1 day', $5, now() + interval '1 day')`,
            [email, "$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$0000000000000000000000000000000000000000000", "Rollback Co", null, "hash"],
          ),
        "23502",
      );

      const after = await owner.query<{ tenants: number; users: number; stores: number }>(
        `SELECT (SELECT count(*)::int FROM tenants) AS tenants,
                (SELECT count(*)::int FROM auth.users WHERE email = $1) AS users,
                (SELECT count(*)::int FROM stores WHERE name = 'Rollback Co') AS stores`,
        [email],
      );

      expect(after.rows[0].tenants).toBe(before.rows[0].tenants);
      expect(after.rows[0].users).toBe(0);
      expect(after.rows[0].stores).toBe(0);
    });

    it("R3: duplicate email is rejected after normalization and changes nothing", async () => {
      const email = uniqueEmail("dupe");
      await register({
        email: email.toUpperCase(),
        password: "correct horse battery staple",
        tenantName: "First Co",
        storeName: "First Store",
      });

      const before = await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM tenants");

      await expect(
        register({
          email: `  ${email.toLowerCase()}  `,
          password: "another long password",
          tenantName: "Second Co",
          storeName: "Second Store",
        }),
      ).rejects.toBeInstanceOf(EmailTakenError);

      const after = await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM tenants");
      expect(after.rows[0].n).toBe(before.rows[0].n);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Login
  // -------------------------------------------------------------------------
  describe("L — login", () => {
    it("L1: correct credentials issue tokens and wrong credentials do not", async () => {
      const email = uniqueEmail("login");
      await register({
        email,
        password: "correct horse battery staple",
        tenantName: "Login Co",
        storeName: "Login Store",
      });

      const good = await login(email, "correct horse battery staple");
      expect(good.accessToken).toBeTruthy();
      expect(await principalFromToken(good.accessToken)).not.toBeNull();

      await expect(login(email, "wrong password entirely")).rejects.toBeInstanceOf(
        InvalidCredentialsError,
      );
    });

    it("L2: an unknown email fails identically and exposes no hash", async () => {
      await expect(login(uniqueEmail("ghost"), "whatever password")).rejects.toBeInstanceOf(
        InvalidCredentialsError,
      );

      const record = await getLoginRecord(uniqueEmail("ghost"));
      expect(record).toBeNull();
    });

    it("L3: the issued token carries no tenant or role claim", async () => {
      const email = uniqueEmail("claims");
      const tokens = await register({
        email,
        password: "correct horse battery staple",
        tenantName: "Claims Co",
        storeName: "Claims Store",
      });

      const payload = JSON.parse(
        Buffer.from(tokens.accessToken.split(".")[1], "base64url").toString("utf8"),
      ) as Record<string, unknown>;

      expect(Object.keys(payload).sort()).toEqual(
        ["aud", "exp", "iat", "iss", "jti", "sid", "sub"].sort(),
      );
      expect(payload.tid).toBeUndefined();
      expect(payload.role).toBeUndefined();
    });

    it("L4: a revoked membership cannot log in", async () => {
      const email = uniqueEmail("revoked-member");
      await register({
        email,
        password: "correct horse battery staple",
        tenantName: "Revoked Co",
        storeName: "Revoked Store",
      });

      await owner.query(
        "UPDATE auth.memberships SET revoked_at = now() WHERE user_id = (SELECT id FROM auth.users WHERE email = $1)",
        [email],
      );

      await expect(login(email, "correct horse battery staple")).rejects.toBeInstanceOf(
        InvalidCredentialsError,
      );
    });
  });

  // -------------------------------------------------------------------------
  // 3. Access tokens
  // -------------------------------------------------------------------------
  describe("T — access tokens", () => {
    it("T1: missing, malformed, expired and wrongly-signed tokens are rejected", async () => {
      const before = __poolSnapshot().acquisitions;
      const secret = new TextEncoder().encode(process.env.AUTH_JWT_SECRET);

      const expired = await new SignJWT({ sid: SESSION_A })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(SESSION_A)
        .setIssuer("pos-web-admin")
        .setAudience("pos-api")
        .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
        .sign(secret);

      const wrongSigner = await new SignJWT({ sid: SESSION_A })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("pos-web-admin")
        .setAudience("pos-api")
        .setExpirationTime("5m")
        .sign(new TextEncoder().encode("a-different-secret-long-enough-to-sign"));

      const wrongAudience = await new SignJWT({ sid: SESSION_A })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("pos-web-admin")
        .setAudience("someone-else")
        .setExpirationTime("5m")
        .sign(secret);

      for (const token of [null, "", "garbage", expired, wrongSigner, wrongAudience]) {
        await expect(principalFromToken(token)).resolves.toBeNull();
      }

      // Every rejection above happened at verification time, before a connection.
      expect(__poolSnapshot().acquisitions).toBe(before);
    });

    it("T2: a well-formed token for a non-existent session is rejected", async () => {
      const token = await signAccessToken(randomUUID());
      await expect(principalFromToken(token)).resolves.toBeNull();
    });

    it("T3: a revoked session is unusable immediately, before the JWT expires", async () => {
      const token = await signAccessToken(SESSION_A);
      expect(await principalFromToken(token)).not.toBeNull();

      await logout(SESSION_A);

      expect(await principalFromToken(token)).toBeNull();
      await expect(withSession(SESSION_A, async () => 1)).rejects.toBeInstanceOf(
        SessionInvalidError,
      );
    });

    it("T4: an expired session is rejected even with a valid token", async () => {
      await owner.query("UPDATE auth.sessions SET expires_at = now() - interval '1 second' WHERE id = $1", [
        SESSION_A,
      ]);

      const token = await signAccessToken(SESSION_A);
      expect(await principalFromToken(token)).toBeNull();
    });

    it("T5: a revoked membership invalidates an existing session", async () => {
      await owner.query(
        "UPDATE auth.memberships SET revoked_at = now() WHERE tenant_id = $1",
        [TENANT_A],
      );

      const token = await signAccessToken(SESSION_A);
      expect(await principalFromToken(token)).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 4. Refresh rotation, grace and reuse
  // -------------------------------------------------------------------------
  describe("F — refresh rotation", () => {
    async function newLogin(): Promise<{ refreshToken: string; accessToken: string }> {
      const email = uniqueEmail("refresh");
      const tokens = await register({
        email,
        password: "correct horse battery staple",
        tenantName: `Refresh Co ${email}`,
        storeName: "Refresh Store",
      });
      return { refreshToken: tokens.refreshToken, accessToken: tokens.accessToken };
    }

    it("F1: rotation issues a new pair and the new refresh token works", async () => {
      const { refreshToken } = await newLogin();

      const first = await refresh(refreshToken);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.grace).toBe(false);
      expect(first.tokens.refreshToken).not.toBe(refreshToken);

      const second = await refresh(first.tokens.refreshToken);
      expect(second.ok).toBe(true);
    });

    it("F2: a lost-response retry inside the grace window still yields a working session", async () => {
      const { refreshToken } = await newLogin();

      const first = await refresh(refreshToken);
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      const firstPrincipal = await principalFromToken(first.tokens.accessToken);
      expect(firstPrincipal).not.toBeNull();

      // Simulate the client never receiving the first response and retrying the old
      // token inside the grace window.
      const retry = await refresh(refreshToken);
      expect(retry.ok).toBe(true);
      if (!retry.ok) return;
      expect(retry.grace).toBe(true);

      // The retried session is the same principal; the grace result is usable.
      const retryPrincipal = await principalFromToken(retry.tokens.accessToken);
      expect(retryPrincipal?.tenantId).toBe(firstPrincipal?.tenantId);
      expect(retryPrincipal?.sessionId).toBe(firstPrincipal?.sessionId);
    });

    it("F3: reuse outside policy revokes the session and every token", async () => {
      const { refreshToken } = await newLogin();

      const first = await refresh(refreshToken);
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      // Consume the one grace re-issue.
      const grace = await refresh(refreshToken);
      expect(grace.ok).toBe(true);

      // A second replay of the same rotated token is treated as theft.
      const reuse = await refresh(refreshToken);
      expect(reuse.ok).toBe(false);
      if (!reuse.ok) {
        expect(reuse.reason).toBe("reuse");
      }

      // The whole family is dead, including the most recently issued token.
      const afterRevocation = await refresh(first.tokens.refreshToken);
      expect(afterRevocation.ok).toBe(false);

      const principal = await principalFromToken(first.tokens.accessToken);
      expect(principal).toBeNull();
    });

    it("F4: an unknown refresh token is rejected without side effects", async () => {
      const result = await refresh(generateRefreshToken());
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("invalid");
      }

      // Seed sessions are untouched.
      const token = await signAccessToken(SESSION_A);
      expect(await principalFromToken(token)).not.toBeNull();
    });

    it("F5: stored refresh material is a hash, never the raw token", async () => {
      const { refreshToken } = await newLogin();
      const hash = hashRefreshToken(refreshToken);

      const stored = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM auth.refresh_tokens WHERE token_hash = $1",
        [hash],
      );
      expect(stored.rows[0].n).toBe(1);

      const rawStored = await owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM auth.refresh_tokens WHERE token_hash = $1",
        [refreshToken],
      );
      expect(rawStored.rows[0].n).toBe(0);
    });

    it("F6: logout by refresh token revokes the session", async () => {
      const { refreshToken, accessToken } = await newLogin();
      expect(await principalFromToken(accessToken)).not.toBeNull();

      await logoutByRefreshToken(refreshToken);

      expect(await principalFromToken(accessToken)).toBeNull();
      const rotated = await refresh(refreshToken);
      expect(rotated.ok).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Cross-tenant access with a real principal
  // -------------------------------------------------------------------------
  describe("X — cross-tenant access", () => {
    it("X1: a valid session cannot read another tenant by direct id or in bulk", async () => {
      const tenantA = await withSession(SESSION_A, async (db) => {
        const direct = await db.execute(
          sql`select count(*)::int as n from stores where id = ${STORE_B}::uuid`,
        );
        const bulk = await db.execute(sql`select count(*)::int as n from stores`);
        const tenantRoot = await db.execute(sql`select count(*)::int as n from tenants`);
        return {
          direct: Number((direct.rows[0] as { n: number }).n),
          bulk: Number((bulk.rows[0] as { n: number }).n),
          tenants: Number((tenantRoot.rows[0] as { n: number }).n),
        };
      });

      expect(tenantA.direct).toBe(0);
      expect(tenantA.bulk).toBe(1);
      expect(tenantA.tenants).toBe(1);
    });

    it("X2: a valid session cannot write into another tenant", async () => {
      await expectPgError(
        () =>
          withSession(SESSION_A, async (db) =>
            db.execute(
              sql`insert into stores (tenant_id, name) values (${TENANT_B}::uuid, 'smuggled')`,
            ),
          ),
        "42501",
      );
    });

    it("X3: the tenant comes from the session row, not from any request value", async () => {
      const principal = await principalFromToken(await signAccessToken(SESSION_A));
      expect(principal?.tenantId).toBe(TENANT_A);
      expect(principal?.tenantId).not.toBe(TENANT_B);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Privilege boundary
  // -------------------------------------------------------------------------
  describe("PR — privilege boundary", () => {
    it("PR1: pos_app cannot read any auth table", async () => {
      for (const table of ["users", "memberships", "sessions", "refresh_tokens"]) {
        await expectPgError(() => app.query(`SELECT * FROM auth.${table} LIMIT 1`), "42501");
      }
    });

    it("PR2: pos_app cannot write any auth table", async () => {
      await expectPgError(
        () => app.query("INSERT INTO auth.sessions (user_id, tenant_id, expires_at) VALUES (gen_random_uuid(), gen_random_uuid(), now())"),
        "42501",
      );
      await expectPgError(
        () => app.query("UPDATE auth.users SET password_hash = 'x'"),
        "42501",
      );
      await expectPgError(() => app.query("DELETE FROM auth.refresh_tokens"), "42501");
    });

    it("PR3: pos_app cannot alter auth tables or their RLS state", async () => {
      await expectPgError(
        () => app.query("ALTER TABLE auth.sessions DISABLE ROW LEVEL SECURITY"),
        "42501",
      );
      await expectPgError(() => app.query("DROP TABLE auth.sessions"), "42501");
      await expectPgError(
        () => app.query("CREATE POLICY bypass ON auth.sessions USING (true)"),
        "42501",
      );
    });

    it("PR4: pos_app has no CREATE privilege on the auth schema", async () => {
      await expectPgError(() => app.query("CREATE TABLE auth.sneaky (id int)"), "42501");
    });

    it("PR5: security definer functions are not executable by PUBLIC", async () => {
      // grantee 0 is the PUBLIC pseudo-role. Reading the ACL directly is more
      // reliable than has_function_privilege('public', ...).
      const rows = await owner.query<{ proname: string; public_execute: boolean }>(
        `SELECT p.proname,
                coalesce(
                  bool_or(a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
                  false
                ) AS public_execute
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           CROSS JOIN LATERAL aclexplode(
             coalesce(p.proacl, acldefault('f', p.proowner))
           ) AS a
          WHERE n.nspname = 'auth' AND p.prosecdef
          GROUP BY p.proname
          ORDER BY p.proname`,
      );

      expect(rows.rows.length).toBeGreaterThan(0);
      for (const row of rows.rows) {
        expect(row.public_execute).toBe(false);
      }
    });

    it("PR6: the context functions pin search_path", async () => {
      const rows = await owner.query<{ proname: string; proconfig: string[] | null }>(
        `SELECT p.proname, p.proconfig
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'pos' AND p.proname IN ('current_tenant_id', 'current_session_id')`,
      );

      expect(rows.rows).toHaveLength(2);
      for (const row of rows.rows) {
        expect(row.proconfig).toContain("search_path=pg_catalog");
      }
    });
  });
});
