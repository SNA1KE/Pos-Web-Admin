# POS Web Admin and Backend - Developer Handoff

## 1. Purpose and repository

This repository contains:

- the Next.js 16 App Router web/admin application;
- REST API routes;
- PostgreSQL schema and migrations;
- tenant/device/employee authentication;
- catalog, inventory, sales, shift and reporting services;
- local Docker PostgreSQL setup and integration tests.

The React Native terminal is maintained independently in `../Pos-Mobile-App`. Keep their API payloads and schema changes synchronized.

Canonical project documentation is under `../docs/`. The latest approved architecture record is `../POS_Architecture_Changes.pdf`; extracted text is in `../POS_Architecture_Changes_extracted.txt`.

## 2. Shared architecture

The system is a shared-cluster, multi-tenant POS:

1. Merchant users authenticate through web sessions.
2. Administrators enroll a tablet by creating a store-bound device credential.
3. The tablet sends `Authorization: Bearer <device-token>`.
4. The tablet lets an active employee sign in with a PIN. The server issues a separate opaque employee-session token.
5. The employee opens a shift on that store/device.
6. The React Native app writes local WatermelonDB receipts and later pushes complete sales.
7. PostgreSQL commits sale, lines, tenders, stock movements/balances and an outbox event atomically.
8. A unified event endpoint returns committed outbox events to enrolled devices.

The implemented device endpoints are still direct slice endpoints. They are not yet the finalized general `/api/sync` contract for arbitrary domains.

## 3. Verified implementation status

### Implemented and source/build verified

- Next.js web application and REST routes.
- PostgreSQL 16 local Docker setup with named volume `pos-pg-data`.
- Drizzle ORM with the `pg` driver.
- Tenant and store foundation.
- RLS, tenant context and database-level session/device verification.
- Merchant registration/login/refresh/logout.
- Store-bound device enrollment/revocation.
- Catalog product/variant CRUD and archive lifecycle.
- Store inventory balances, manual adjustments, movements and low stock.
- Sale settings, atomic sales, idempotency, tenders and inventory depletion.
- Employee/PIN sessions and lockout.
- Shift open/close/review and cash reconciliation.
- Web sales, inventory, employee and shift pages.
- Unified event pull and inventory snapshot endpoints.
- Sale batch push wrapper.
- Named-volume PostgreSQL persistence.
- Next.js production build and TypeScript validation.

### Implemented but not fully verified

- `POST /api/sync` batch push: source exists and has focused tests, but a full live transport/reconnect/multi-device verification is incomplete.
- Unified `/api/sync/events` and inventory snapshot: routes and backend tests exist; cross-device/mobile propagation is not fully verified.
- Sale reconciliation and remote receipt detail in the mobile app.
- Production hosting, backups, PITR and failover.

### Partially implemented

- General sync contract: only catalog pulls, unified events, inventory snapshot and sale push are implemented.
- Returns/refunds/void endpoints exist in source/migrations, but the product workflow and end-to-end approval are not complete.
- Reports and commissions exist as backend/UI slices, but are not fully verified.
- Support diagnostics exist; the separate production support/God-Mode system is not production-ready.

### Not implemented

- Hosted PostgreSQL/PITR provisioning and recovery runbooks.
- Stale-cursor/full-resync protocol.
- Outbox retention/pruning.
- Shift outbox events/mobile shift synchronization.
- Complete audit-log portal/operations.
- Thermal printer module.
- Dashboard completion.
- CSV import.
- Refund/void approval and general ledger corrections.
- Offline employee PIN verification.

### Requires a product or architecture decision

- Per-currency display precision and cash rounding.
- Tax rounding beyond `half_up`.
- Append-only ledger correction/refund policy.
- Shared-drawer shift model and remote shift close semantics.
- Offline PIN caching/rotation.
- Schema minimum supported version policy.
- Outbox retention and stale-cursor recovery.
- Shift, refund and tax event synchronization.

## 4. Technology and package scripts

Versions in the repository:

- Next.js 16.3.6
- React 19.2.8
- Node.js: no project engine is pinned, but use Node 22 LTS or newer for compatibility
- PostgreSQL 16
- Drizzle ORM 0.45.4 / drizzle-kit 0.31.11
- `pg` 8.23.1
- TypeScript 5
- Vitest 5

Package scripts:

```powershell
npm run dev
npm run build
npm start
npm run lint
npm run db:generate
npm run db:migrate
npm run db:reset
npm run test:db
npm run validate:openapi
```

Do not use `drizzle-kit push`. The project relies on reviewed SQL migrations and custom RLS/grants.

## 5. Database and isolation

Primary schema files are under `src/db/schema/`. Custom SQL migrations are under `drizzle/`. The migration journal is currently through `0019_schema_parity.sql`.

Important tables:

- `tenants`, `stores`
- `auth.users`, `auth.memberships`, `auth.sessions`, `auth.refresh_tokens`
- `auth.devices`, `auth.employee_sessions`
- `products`, `product_variants`
- `inventory_balances`, `inventory_adjustments`, `inventory_movements`
- `store_checkout_settings`
- `sales`, `sale_lines`, `sale_tenders`
- `shifts`, `shift_events`, `audit_events`
- `sync_counters`, `outbox_events`

Runtime isolation is implemented in `src/db/client.ts`:

- `withSession(sessionId, callback)` establishes a transaction-scoped merchant session context.
- `withDevice(tokenHash, callback)` establishes device/store/tenant context.
- `pos.current_tenant_id()` resolves tenant context from database session/device state, not a caller-supplied tenant id.
- Tenant-owned tables use `ENABLE` + `FORCE` RLS and least-privilege grants.
- `pos_app` is non-owner and has no `BYPASSRLS`.
- Tenant identity must never be accepted from request JSON or query parameters.

The database role and migration rules are documented in `db/README.md`.

## 6. Authentication and authorization

### Merchant web session

Routes under `src/app/api/auth/` implement registration, login, access-token refresh, logout and current-user lookup.

Relevant code:

- `src/auth/service.ts`
- `src/auth/tokens.ts`
- `src/auth/principal.ts`
- `src/db/client.ts`

Access tokens carry no authoritative tenant/role claim. The server resolves active database sessions and memberships.

### Devices

Device routes:

- `GET/POST /api/devices`
- `POST /api/devices/:id/revoke`

Relevant code:

- `src/devices/service.ts`
- `src/devices/tokens.ts`
- `src/app/api/sync/*`

Only a SHA-256 hash of the device bearer credential is persisted. The credential is store-bound. Device context is verified on every request.

### Employees and PIN sessions

The online employee login endpoint is:

```text
POST /api/sync/employees/login
Authorization: Bearer <device-token>
```

The PIN is Argon2 verified in the backend. Five failures lock an employee for five minutes. The returned opaque employee-session token is separate from the device token.

Logout:

```text
POST /api/sync/employees/logout
X-Employee-Session: <employee-session-token>
```

An open shift currently blocks employee logout. Online sessions are cached by the terminal, but that cache is not offline PIN verification.

## 7. Sales and checkout

Checkout settings are served by:

```text
GET /api/sync/checkout-config
Authorization: Bearer <device-token>
```

The response contains the store, currency scale, tax setting and active employees assigned to that store.

Single sale:

```text
POST /api/sync/sales
Authorization: Bearer <device-token>
X-Employee-Session: <employee-session-token>
```

Batch sale:

```text
POST /api/sync
Authorization: Bearer <device-token>
```

The batch shape is `{ "sales": [{ "employeeSessionToken": "...", "sale": {...} }] }`.

Core implementation:

- `src/sales/service.ts`
- `src/sales/validation.ts`
- `src/sales/fingerprint.ts`
- `src/sales/money.ts`
- `src/app/api/sync/route.ts`
- `src/app/api/sync/sales/route.ts`

Sale validation requires:

- 1-200 lines;
- 1-20 tenders;
- exact decimal strings, never JSON numbers;
- a supported tender type;
- cash-only change;
- a matching open shift/device/employee;
- exact checkout settings;
- a server re-read of variant prices.

The idempotency key is `tenant_id + clientSaleId`. The canonical payload fingerprint includes settings, employee, shift, lines and tenders. Same key plus identical fingerprint is replay success; materially different payload is conflict; replay from a different store is conflict.

Sale, lines, tenders, inventory movements, balance updates and the outbox event are committed together. Insufficient stock or settings/price mismatches cause no writes.

## 8. Shifts

Endpoints:

```text
GET  /api/sync/shifts
POST /api/sync/shifts
POST /api/sync/shifts/:id/close
```

Web management routes are under `src/app/api/shifts/` and dashboard pages under `src/app/dashboard/shifts/`.

Enforced by source/migrations:

- one open shift per tenant/store/employee;
- one open shift per tenant/device;
- the employee must match the open shift;
- only the opening employee or authorized web manager closes it;
- a queued sale referencing a closed shift is rejected;
- exact replay of an already committed sale remains accepted.

Expected cash is:

```text
openingFloat + cashTenderTotal - changeTotal
```

Paid-in/paid-out, tips and commissions are not represented in this cash formula.

## 9. Catalog and inventory synchronization

Catalog pull:

```text
GET /api/sync/catalog?cursor=<decimal>&limit=<1..500>
```

Unified event pull:

```text
GET /api/sync/events?cursor=<decimal>&limit=<1..500>
```

Both require device bearer auth and use a per-tenant, commit-safe outbox position.

Inventory snapshot:

```text
GET /api/sync/inventory/snapshot
```

It returns the current store balances and the tenant-wide cursor watermark. The snapshot and watermark are read in a `REPEATABLE READ` transaction.

Important source limitation:

- `GET /api/sync/catalog` filters to `aggregateType = "product"`.
- `/api/sync/events` contains product, inventory and sale events.
- Mobile catalog and event logic are wired.
- Shift events and an approved stale-cursor/full-resync protocol are not implemented.

## 10. Outbox and cursor

`src/db/outbox.ts` appends events inside the business transaction. `sync_counters` assigns a per-tenant contiguous position.

The v1 protocol is at-least-once:

- the cursor advances only over committed events;
- rewinding a cursor redelivers events;
- exactly-once business effects require consumer-side deduplication;
- batch push failures are independently acknowledged.

Outbox is not yet retained/pruned. No stale-cursor response or resync marker is implemented.

Producer status:

- product create/update/archive events;
- inventory adjustment and balance-change events;
- sale-completed event;
- shift opened/closed events are not published.

## 11. API and web surfaces

Major route groups:

- auth: `src/app/api/auth/*`
- catalog: `src/app/api/catalog/*`
- devices: `src/app/api/devices/*`
- inventory: `src/app/api/inventory/*`
- sales: `src/app/api/sales/*`
- shifts: `src/app/api/shifts/*`
- store settings: `src/app/api/store-settings/*`
- sync: `src/app/api/sync/*`
- employees: `src/app/api/employees/*`
- reports: `src/app/api/reports/*`
- support: `src/app/api/support/*`

Dashboard pages are under `src/app/dashboard/`.

OpenAPI artifacts should be checked under `../docs/api/`. Run `npm run validate:openapi`.

## 12. Local setup on a new Windows PC

### Required software

1. Node.js 22.11 or newer.
2. npm.
3. Docker Desktop with WSL 2 and Linux containers.
4. PostgreSQL 16-compatible client tools optional; Docker is sufficient for the app.
5. Git.
6. JDK 17 only if running the Android app from this workspace.

### Clone and install

```powershell
git clone <web-repository-url>
cd Pos-Web-Admin
npm install
```

The install is not known to require strict npm peer resolution for this web repo. Do not copy real credentials.

### Environment

```powershell
Copy-Item .env.example .env.local
```

Populate `.env.local` and `.env.test` from `.env.example`. Obtain local development values from the project owner or create your own Docker credentials.

Required classes of values:

- `DATABASE_URL`: `pos_app` runtime role;
- `DIRECT_DATABASE_URL`: `pos_migrator` migration role;
- `TEST_DATABASE_URL`;
- `TEST_DIRECT_DATABASE_URL`;
- `AUTH_JWT_SECRET`: at least 32 random characters.

Generate a local signing key:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Never commit the populated files.

### Start PostgreSQL

```powershell
docker compose -f db/docker-compose.dev.yml up -d
docker compose -f db/docker-compose.dev.yml ps
```

The Compose file exposes PostgreSQL on `127.0.0.1:55432` and uses named volume `pos-pg-data`.

Ensure bootstrap passwords in `db/bootstrap/0001_roles.sql` and `.env*` match. Do not infer or reuse a production password.

### Initialize/migrate

```powershell
npm run db:migrate
npm run test:db
```

Database migration and reset details are in `db/README.md`.

Important: `npm run db:reset` drops database objects and should only be run intentionally in an isolated local database.

### Start backend

```powershell
npm run dev
```

The default URL is `http://localhost:3000`.

Useful health routes:

- `GET /api/health`
- `GET /api/ready`

### OpenAPI and tests

```powershell
npm run validate:openapi
npx tsc --noEmit
npm run build
npm run test:db
npm run lint
```

The DB suite skips or fails loudly when database credentials/environment are absent or PostgreSQL is unreachable.

## 13. Docker and database operations

Current compose setup:

- PostgreSQL 16
- named volume `pos-pg-data`
- host port `55432`
- container `pos-pg-dev`
- `restart: unless-stopped`
- init scripts for roles/database

A `pg_dump` backup procedure is historical, not an automated feature.

Before migrations or upgrades:

1. verify the target database;
2. create a `pg_dump`;
3. inspect the migration journal;
4. run `npm run db:migrate`;
5. run `npm run test:db`;
6. verify RLS as `pos_app`, not as an owner.

Never run `db:reset` against hosted or shared data.

## 14. Test evidence and current status

Source and local validation in this checkout:

- Next.js build: passed.
- Web TypeScript: passed.
- Web lint: failed; current run reports 71 errors and 85 warnings.
- Android app: debug and release Gradle builds passed after running `assembleDebug assembleRelease`.
- Mobile TypeScript: passed.
- Mobile lint: passed.
- Mobile Jest: 59 passed and 1 timed out (employee PIN screen test); the suite is not currently fully green.
- Docker DB suite: could not run because Docker Desktop was unavailable; it failed all database cases with `ECONNREFUSED 127.0.0.1:55432`, not as a pass or skip.

Earlier historical reports claimed:

- 154 or 153 DB tests passing;
- 60 mobile tests passing;
- Android emulator UI flows and some sale restart/reconnect flows.

Those are historical evidence. Source now contains additional migrations/tests, and current reruns show mobile and Docker conditions are different. Use the above current reruns as the current status.

## 15. Known bugs and limitations

1. Docker and database tests require Docker Desktop to be running.
2. Backend lint backlog is 71 errors and 85 warnings in the latest run.
3. Mobile employee PIN screen Jest test timed out in the latest run.
4. Release Android manifest currently also enables cleartext traffic; it is not a TLS-only release.
5. Release signing uses the debug keystore.
6. The mobile `/api/sync/inventory/snapshot` and event consumers are implemented but have limited real-device verification.
7. Remote receipt detail UI is incomplete.
8. No stale-cursor/full-resync behavior.
9. No outbox pruning.
10. No physical Android device, hosted DB, CI/CD or production backup/recovery verification.

## 16. Priority roadmap

### P0

1. Bring up Docker and run the full database suite on a clean named-volume database.
   - Acceptance: all current Vitest files pass against `pos_app`/`pos_migrator`.
2. Fix or stabilize the mobile PIN screen timeout and rerun all Jest suites.
3. Complete real two-device A and B sale/inventory sync acceptance.
4. Verify initial inventory snapshot and same-device reconciliation on real SQLite/Android.
5. Define and implement stale-cursor/full-resync handling and outbox retention.

### P1

- finalize `/api/sync` atomic push/pull contract for all supported domains;
- add shift outbox events and mobile shift reconciliation;
- finish remote receipt detail and reconciliation tests;
- fix backend lint backlog;
- replace debug release signing and enforce TLS-only release networking;
- add hosted PostgreSQL/PITR and backup restore runbooks;
- add CI for web build, lint, DB tests and Android builds.

### P2

- dashboard and report completeness;
- CSV import;
- thermal printer;
- audit portal;
- support/God-Mode tooling;
- refunds/voids and ledger corrections;
- offline PIN policy and implementation.

## 17. Developer rules

- preserve `AGENTS.md`;
- do not reset or destructively modify database data;
- do not use `drizzle-kit push`;
- do not bypass RLS or accept caller-supplied tenant/store context;
- do not commit secrets or keystores;
- keep mobile and backend contracts aligned;
- treat outbox delivery as at-least-once;
- mark open decisions explicitly rather than guessing.
