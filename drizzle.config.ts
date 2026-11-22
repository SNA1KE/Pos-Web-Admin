import { defineConfig } from "drizzle-kit";

/**
 * Migrations must run as the migration role against a direct (non-pooled) endpoint.
 * `drizzle-kit push` is prohibited: it can drop objects and bypass the migration
 * journal, which would silently discard the custom RLS migration.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
  dbCredentials: {
    url: process.env.DIRECT_DATABASE_URL ?? "",
  },
});
