-- Rollback for 0000_init.sql. LOCAL DEV / RECOVERY ONLY.
--
-- Drop order matters: `stores` holds the foreign key to `tenants`.
--
-- WARNING: destroys all tenant and store data in the target database. There is no
-- PITR target for local development. Never run this against a hosted environment;
-- use a restore instead.
--
--   psql "$DIRECT_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/rollback/0000_down.sql

DROP TABLE IF EXISTS "stores";--> statement-breakpoint

DROP TABLE IF EXISTS "tenants";
