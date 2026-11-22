-- LOCAL DOCKER INIT ONLY. Not used in hosted environments.
--
-- Runs on first container boot, connected to the default `postgres` database, as the
-- bootstrap superuser. Its only job is to create the application database owned by
-- `pos_migrator`, so the migration role owns the schema and the bootstrap superuser
-- does not.
--
-- Passwords here are throwaway local credentials. Never reuse them anywhere else.

CREATE DATABASE pos_dev OWNER pos_migrator;

\connect pos_dev

GRANT USAGE ON SCHEMA public TO pos_app;

-- Throwaway local-only passwords so .env.example URLs work after `docker compose up`.
-- Hosted environments set these from a secret manager instead.
ALTER ROLE pos_app PASSWORD 'pos_app_dev';
ALTER ROLE pos_migrator PASSWORD 'pos_migrator_dev';
