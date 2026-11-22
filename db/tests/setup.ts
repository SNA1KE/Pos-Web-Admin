import { config } from "dotenv";

// Load local test credentials if a .env.test exists. CI provides real env vars.
config({ path: ".env.test", quiet: true });

if (process.env.TEST_DATABASE_URL) {
  // `withSession()` reads DATABASE_URL at first use. Point it at the app role so the
  // tests exercise the same path production uses (pos_app, subject to RLS).
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

// Single connection is deliberate: test C7 proves context does not leak when a
// pooled connection is reused for a different session.
process.env.DATABASE_POOL_MAX ??= "1";

// A deterministic signing key for the auth suite. Never used outside tests.
process.env.AUTH_JWT_SECRET ??= "test-only-jwt-signing-secret-that-is-long-enough";

// A skipped security suite must be obvious, not look like a green run. This lives in
// the setup file because vitest buffers console output from files whose suites are
// entirely skipped. Written to stderr so it survives stdout capture too.
if (!process.env.TEST_DATABASE_URL || !process.env.TEST_DIRECT_DATABASE_URL) {
  process.stderr.write(
    "\n[db-tests] SKIPPED: set TEST_DATABASE_URL and TEST_DIRECT_DATABASE_URL to run the RLS security suite.\n" +
      "[db-tests] A skipped security suite is NOT a passing security suite.\n\n",
  );
}
