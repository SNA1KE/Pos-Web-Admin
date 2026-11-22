#!/usr/bin/env node
/**
 * Resets the LOCAL development database and re-applies every migration.
 *
 * Destructive convenience script for a disposable local database. It refuses to
 * run against anything that is not loopback unless ALLOW_REMOTE_RESET=1 is set
 * explicitly, so a copied production URL cannot be wiped by accident.
 *
 * Usage:
 *   DIRECT_DATABASE_URL=postgresql://pos_migrator:...@127.0.0.1:5432/pos_dev npm run db:reset
 *
 * Uses the `pg` driver rather than the psql binary so it works anywhere Node runs.
 */

import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { Client } from "pg";

const url = process.env.DIRECT_DATABASE_URL;

if (!url) {
  console.error("db:reset: DIRECT_DATABASE_URL is not set. Refusing to run.");
  process.exit(1);
}

let hostname;
try {
  hostname = new URL(url).hostname;
} catch {
  console.error("db:reset: DIRECT_DATABASE_URL is not a valid URL. Refusing to run.");
  process.exit(1);
}

const loopback = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
if (!loopback.has(hostname) && process.env.ALLOW_REMOTE_RESET !== "1") {
  console.error(
    `db:reset: refusing to reset a non-local database (${hostname}).\n` +
      "Set ALLOW_REMOTE_RESET=1 only if you are certain this is a disposable database.",
  );
  process.exit(1);
}

const TEARDOWN = `
DROP TABLE IF EXISTS "shift_events" CASCADE;
DROP TABLE IF EXISTS "shifts" CASCADE;
DROP TABLE IF EXISTS "audit_events" CASCADE;
DROP TABLE IF EXISTS "refunds" CASCADE;
DROP TABLE IF EXISTS "sales_return_lines" CASCADE;
DROP TABLE IF EXISTS "sales_returns" CASCADE;
DROP TABLE IF EXISTS "inventory_movements" CASCADE;
DROP TABLE IF EXISTS "inventory_adjustments" CASCADE;
DROP TABLE IF EXISTS "inventory_balances" CASCADE;
DROP TABLE IF EXISTS "sale_tenders" CASCADE;
DROP TABLE IF EXISTS "sale_lines" CASCADE;
DROP TABLE IF EXISTS "sales" CASCADE;
DROP TABLE IF EXISTS "store_checkout_settings" CASCADE;
DROP TABLE IF EXISTS "product_variants" CASCADE;
DROP TABLE IF EXISTS "products" CASCADE;
DROP TABLE IF EXISTS
  "tip_records",
  "commission_records",
  "commission_rules",
  "support_sessions",
  "support_users",
  "store_settings",
  "refunds",
  "sales_return_lines",
  "sales_returns",
  "customers",
  "store_checkout_settings",
  "sales",
  "sale_tenders",
  "sale_lines",
  "inventory_movements",
  "inventory_balances",
  "inventory_adjustments",
  "shift_events",
  "shifts",
  "audit_events",
  "product_variants",
  "products",
  "outbox_events",
  "sync_counters",
  "stores",
  "tenants" CASCADE;
DROP SCHEMA IF EXISTS "auth" CASCADE;
DROP SCHEMA IF EXISTS "pos" CASCADE;
DROP SCHEMA IF EXISTS "drizzle" CASCADE;
`;

const client = new Client({ connectionString: url, application_name: "pos-db-reset" });
await client.connect();

try {
  // Roles are deliberately NOT re-created here. Creating roles and setting their
  // attributes requires a superuser, and this script connects as pos_migrator.
  // Roles are provisioned once per environment (db/bootstrap/0001_roles.sql run by
  // an administrator, or the docker-compose init scripts for local dev).
  console.log("db:reset: dropping project objects");
  await client.query(TEARDOWN);
} finally {
  await client.end();
}

console.log("db:reset: running migrations");
// Invoke the CLI through node directly instead of `npx` + shell, which avoids
// shell-escaping and the DEP0190 warning on Windows.
execFileSync(
  process.execPath,
  [join("node_modules", "drizzle-kit", "bin.cjs"), "migrate"],
  { stdio: "inherit", env: process.env },
);

console.log("db:reset: complete");
