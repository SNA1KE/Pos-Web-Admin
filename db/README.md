# Database Foundation

Phase 1: `tenants` + `stores`, two roles, RLS, and the tenant-context mechanism.
API-01 adds the `auth` schema and merchant authentication on top of it.
CAT-01 adds the product catalog and the minimal transactional-outbox writer.
SYNC-01 adds revocable store-bound device credentials, the device branch of tenant
context, and a device-authenticated catalog pull endpoint.
INV-01 adds per-store stock balances, idempotent adjustment requests, an append-only
movement ledger, and `inventory.adjusted` outbox events.

## Roles

| Role | Purpose | Attributes |
|---|---|---|
| `pos_app` | Runtime. Every application query. | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, **not** a member of `pos_migrator` |
| `pos_migrator` | Migrations and fixtures only. | `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` |

`pos_migrator` owns the tables; `pos_app` is granted the minimum. Passwords are never
stored in this repo — set them from your secret manager:

```sql
ALTER ROLE pos_app PASSWORD '...';
ALTER ROLE pos_migrator PASSWORD '...';
```

## Local setup

```bash
docker compose -f db/docker-compose.dev.yml up -d
cp .env.example .env.local        # fill in passwords, AUTH_JWT_SECRET, DATABASE_URL
npm run db:migrate                # applies all nine migrations
npm run test:db
```

Copy the same connection values into `.env.test` for the database suite. The compose
file creates the database owned by `pos_migrator` so that the owner is not the
bootstrap superuser.

Generate a signing key for local development:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

## Migrations

```bash
npm run db:generate    # after changing src/db/schema/*, generates NNNN_*.sql
npm run db:migrate     # applies pending migrations
npm run db:reset       # DROPS everything and re-applies (local only)
```

| Migration | Contents |
|---|---|
| `0000_init.sql` | `tenants`, `stores`, grants |
| `0001_rls.sql` | policies, `FORCE` RLS, `pos` schema and context function |
| `0002_auth.sql` | `auth` schema: users, memberships, sessions, refresh tokens |
| `0003_auth_functions.sql` | session-resolved tenant context, auth functions, privilege boundary |
| `0004_catalog.sql` | `products`, `product_variants`, `sync_counters`, `outbox_events` |
| `0005_catalog_rls.sql` | catalog/outbox policies, `FORCE` RLS, least-privilege grants |
| `0006_devices.sql` | `auth.devices`: store-bound credential hashes, expiry, revocation |
| `0007_device_functions.sql` | device tenant context, enrollment/listing/revocation, device-aware context functions |
| `0008_dashing_natasha_romanoff.sql` | inventory balances, adjustments, movements, RLS/grants; tenant-aware indexes |

**`drizzle-kit push` is prohibited.** It diffs the live database and can drop
objects — including the policies created by the custom migrations — and it bypasses
the migration journal. Only `generate` and `migrate` are used.

`0004_catalog.sql` was generated and then reordered by hand in one respect: the
`products_id_tenant_unique` index is created immediately after `products`, because
drizzle emits the `ALTER TABLE ... ADD CONSTRAINT` block (which contains
`product_variants`' tenant-aware composite FK) before the trailing `CREATE INDEX`
block. PostgreSQL resolves the referenced unique index when the FK is added, so the
generated order fails. The snapshot is unaffected by statement order; regenerating
produces the same objects.

`0008_dashing_natasha_romanoff.sql` has the same ordering constraint: the unique
indexes on `stores (id, tenant_id)`, `product_variants (id, tenant_id)` and
`inventory_adjustments (id, tenant_id)` must exist before the inventory composite
foreign keys are added. The inventory RLS policies and grants are appended to that
same generated migration; there is no separate custom inventory migration. If
regenerating, preserve that order and re-append RLS/grants.

RLS and the auth functions are intentionally **not** declared in the Drizzle schema.
They live in custom migrations so that policies, `FORCE`, grants and `SECURITY
DEFINER` bodies are reviewed and versioned together. `0002`/`0003` hold a copy of the
previous schema snapshot, which is why `0003_snapshot.json` matches `0002_snapshot.json`.

## Tenant isolation

`withSession(sessionId, fn)` in `src/db/client.ts` is the only way merchant requests
touch tenant data. Device-authenticated catalog reads use `withDevice(tokenHash, fn)`
instead; both helpers establish transaction-scoped context and neither accepts a
tenant or store id from the caller. `withSession`:

1. rejects a missing or malformed session id **before** acquiring a connection;
2. opens a transaction and calls `set_config('app.session_id', $1, true)`
   (transaction-scoped — never session-scoped `SET`, which would leak across a
   pooled connection);
3. resolves the session through `auth.resolve_session()`, aborting if it is unknown,
   revoked, expired, or has no active membership;
4. verifies `pos.current_tenant_id()` agrees with the resolved tenant before running
   any query;
5. runs the callback with a transaction-bound Drizzle instance;
6. outside production, verifies the setting is gone after `COMMIT`.

**Tier 2.** `pos.current_tenant_id()` does not read a tenant id from the caller. It is
`SECURITY DEFINER`, owned by `pos_migrator`, and resolves the session id against
`auth.sessions` joined to an active `auth.memberships` row, returning the tenant from
database state. A tenant can no longer be *named*, only *proven*.

Consequences worth knowing:

- The legacy `app.tenant_id` setting grants **nothing**. Test I12 proves it.
- `pos_app` holds `USAGE` on schema `auth` (needed to call functions) and **zero**
  table privileges, so it cannot enumerate live sessions or self-issue a context.
  Test G10 asserts this.
- `pos.current_tenant_id()` returns `NULL` for missing, empty, malformed, revoked or
  expired context, so those cases read zero rows and fail writes with `42501` instead
  of raising a cast error. **There is no default tenant.**

### What RLS does and does not protect

Tier 2 removes the "set the GUC to any tenant" primitive: forging access requires a
live session row. It does **not** protect against a stolen session handle or refresh
token, a compromised application host, SQL injection executed as the *definer* role,
or a superuser/`BYPASSRLS` role. Rate limiting, CSRF hardening and transport security
remain separate controls.

### `FORCE` RLS and fixtures

`stores` uses `ENABLE` **and** `FORCE` RLS. Without `FORCE`, the table owner silently
bypasses its own policies, so an accidental ownership change would disable isolation.
The cost is real and worth knowing:

- **Fixtures and data migrations need a resolvable session too**, including when
  running as `pos_migrator`. A maintenance `UPDATE stores SET ...` with no context
  will affect zero rows — deliberately, but it looks like a no-op bug.
- Test helpers do this via `asOwnerWithSession()`.
- `TRUNCATE` is unaffected by RLS (and is not granted to `pos_app`).

### Device context (`withDevice`)

`withDevice` hashes the presented bearer token before it reaches the database and sets
the transaction-local `app.device_token_hash` setting. It then resolves that hash
through `auth.resolve_device()` and cross-checks that `pos.current_tenant_id()` and
`pos.current_device_id()` agree before running the callback. A missing, malformed,
unknown, expired or revoked credential resolves to no row and is rejected as
`DeviceInvalidError`; it cannot fall back to a session or a guessed tenant. Like
`withSession`, the setting is cleared by `COMMIT`; the non-production guard verifies
that it did not survive.

The device binding is validated **at enrollment** by `auth.create_device()`: the store
must be live and belong to the caller's tenant. The context functions deliberately do
not join `stores`, because `stores` is `FORCE` RLS and joining it from the
`SECURITY DEFINER` context function would recurse. The response therefore reports the
device's enrolled store id, while catalog data remains tenant-wide.

### Auth schema privileges

- `pos_app` has `USAGE` on schema `auth` and no table privileges.
- Every entry point is a `SECURITY DEFINER` function with `SET search_path =
  pg_catalog`, `EXECUTE` revoked from `PUBLIC`, granted only to `pos_app`.
- `auth` tables have RLS enabled with no policies, so a future accidental table grant
  still yields zero rows for a non-owner.

### Rules for every new tenant-owned table

1. `tenant_id uuid NOT NULL REFERENCES tenants(id)`.
2. `ENABLE` **and** `FORCE` ROW LEVEL SECURITY.
3. One policy for `ALL` with both `USING` and `WITH CHECK` against
   `pos.current_tenant_id()`.
4. No `DELETE` grant. Soft lifecycle uses an explicit timestamp: `deleted_at` for
   hidden deletion, or a domain state such as `archived_at` for a visible, reversible
   state (catalog uses `archived_at`; see DECISIONS CAT-01).
5. Every non-primary unique index includes `tenant_id`; otherwise it collides across
   tenants and leaks row existence through duplicate-key errors.
6. Tenant-owned references to other tenant-owned rows use a **composite** FK that
   includes `tenant_id` (e.g. `product_variants (product_id, tenant_id) ->
   products (id, tenant_id)`), backed by `UNIQUE (id, tenant_id)` on the parent. A
   plain `product_id` FK would allow a cross-tenant link that still passes both rows'
   RLS checks.

Tests G5, G6, G9 enforce 2, 5 and 3 respectively by enumerating the catalogs, so a
new table that forgets the pattern fails the suite rather than passing silently.
G10/G11 guard the auth privilege boundary; P1b proves catalog/inventory tables have
no `DELETE` grant and that the outbox and inventory ledgers have no `UPDATE` grant.

## Catalog and outbox (CAT-01)

| Table | Purpose | Runtime grants |
|---|---|---|
| `products` | Parent product; `archived_at` is its visible lifecycle state | `SELECT, INSERT, UPDATE` |
| `product_variants` | Sellable SKU; money is `numeric(19,6)`, transported as strings | `SELECT, INSERT, UPDATE` |
| `sync_counters` | One row per tenant; monotonic outbox position | `SELECT, INSERT, UPDATE` |
| `outbox_events` | Append-only change log used by future sync | `SELECT, INSERT` |

- **Money** is exact decimal `numeric(19,6)` and never a JSON number. Six fractional
  digits is a storage superset of current ISO 4217 minor units and deliberately does
  **not** assume two decimals. Per-currency display precision and rounding remain
  open (OPEN-DECISIONS #5) and are not encoded in the database.
- **Archive, not delete.** `archived_at` is separate from `deleted_at`: archived rows
  stay visible under the `archived` filter and are restorable, whereas `deleted_at`
  means hidden from the application. No `DELETE` privilege exists for `pos_app`.
- **SKU/barcode uniqueness** is per tenant and partial on `archived_at IS NULL`, so
  removing a variant frees its code while history keeps its own copy. Archiving a
  product does not archive its variants, so its SKUs remain reserved.
- **Outbox writer** is `appendOutboxEvent()` in `src/db/outbox.ts`. It takes the next
  position with `INSERT ... ON CONFLICT (tenant_id) DO UPDATE SET next_position =
  next_position + 1 RETURNING`, inside the same `withSession()` transaction as the
  catalog rows. The row lock serializes writers for one tenant; a rollback releases
  the position. `xid8` is not used. The payload is a versioned (`v: 1`), self-contained
  snapshot.
- `pos_app` cannot `UPDATE` or `DELETE` outbox rows, so emitted events are immutable.
- This is **not** a sync endpoint and not the mobile sync engine; only the reusable
  writer the catalog needs exists.

## Inventory (INV-01)

| Table | Purpose | Runtime grants |
|---|---|---|
| `inventory_balances` | Current quantity and optional low-stock threshold per store/variant | `SELECT, INSERT, UPDATE` |
| `inventory_adjustments` | Immutable request record used for idempotent retries | `SELECT, INSERT` |
| `inventory_movements` | Append-only stock ledger with before/after quantities | `SELECT, INSERT` |

- **Quantity is not money.** Columns are unconstrained PostgreSQL `numeric` values
  transported as strings and normalized as exact decimals. This supports
  weight/volume products without imposing a universal 2- or 3-decimal rule. The
  application input bound is 15 integer and 12 fractional digits; no rounding is
  performed.
- **Append-only history.** A correction is another movement. `pos_app` cannot
  `UPDATE` or `DELETE` adjustments or movements. `quantity_after = quantity_before +
  quantity_delta` and all three quantities are constrained, so a malformed ledger row
  cannot be inserted.
- **Adjustments are transactional.** The service locks the balance row with
  `SELECT ... FOR UPDATE`, computes the exact new quantity, writes the adjustment and
  movement, updates the balance, and appends the outbox event in one
  `withSession()` transaction. A decrease below zero rolls the whole transaction back.
- **Idempotency.** The client sends a UUID `idempotencyKey`, stored as
  `client_request_id` with a unique `(tenant_id, client_request_id)` index. A SHA-256
  request fingerprint distinguishes a safe replay from a conflicting reuse. A
  transaction-scoped advisory lock serializes concurrent retries.
- **Low stock** is `quantity <= low_stock_threshold` when a threshold is set. The
  threshold is per store/variant and can be set with an adjustment.
- **Outbox.** Each committed adjustment emits `inventory.adjusted` with
  `aggregateType = 'inventory'` and `aggregateId = variantId`, using the same
  `sync_counters` mechanism as the catalog. Mobile inventory consumption is not part
  of this slice.
- Tenant-owned foreign keys are composite (`store_id, tenant_id` and `variant_id,
  tenant_id`). The actor is constrained to `auth.memberships (tenant_id, user_id)`.

## Rollback

```bash
psql "$DIRECT_DATABASE_URL" -f db/rollback/0001_down.sql   # policies, function, pos schema
psql "$DIRECT_DATABASE_URL" -f db/rollback/0000_down.sql   # tables
```

There is no `0003_down.sql`: dropping schema `auth` also removes its functions and
policies. The catalog and inventory tables have no down migration yet; `npm run
db:reset` drops `auth`, `pos`, `drizzle` and all nine public tables, then re-applies
every migration.
It does **not** recreate roles — those require a
superuser and are provisioned once per environment (`db/bootstrap/0001_roles.sql`, or
the compose init scripts). It refuses to run against a non-loopback host unless
`ALLOW_REMOTE_RESET=1`.

**There is no PITR target yet** — DB-01 (hosted Postgres, 7-day PITR) is not started.
This foundation has no production recovery guarantee; `0000_down.sql` destroys data.

## Tests

```bash
npm run test:db
```

Requires `TEST_DATABASE_URL` (as `pos_app`), `TEST_DIRECT_DATABASE_URL` (as
`pos_migrator`) and `AUTH_JWT_SECRET`. Without the database URLs the suite **skips
with a loud warning** rather than passing silently.

Files:

- `db/tests/rls.test.ts` — Phase 1 foundation guards, context establishment,
  isolation, privileges, migration state (40 assertions).
- `db/tests/auth.test.ts` — registration atomicity, login, token validation,
  rotation/grace/reuse, cross-tenant access, privilege boundary (27 assertions).
- `db/tests/catalog.test.ts` — validation/money precision, CRUD, variants,
  SKU/barcode uniqueness, archive semantics, tenant isolation (including the
  composite FK), cashier/unauthorized denial, transactional rollback and outbox
  atomicity/contiguity (22 assertions).
- `db/tests/devices.test.ts` — device enrollment/revocation and credential boundary
  (11 assertions).
- `db/tests/sync.test.ts` — device-authenticated catalog pull and cursor behavior
  (8 assertions).
- `db/tests/inventory.test.ts` — opening stock, fractional adjustments, low-stock
  filtering/search, tenant/store isolation, idempotent retries/conflicts, archived
  and unauthorized writes, concurrent updates, rollback and outbox atomicity
  (11 assertions).

The suite is meaningful only against a non-owner role: running it as the owner would
make isolation tests pass for the wrong reason.
