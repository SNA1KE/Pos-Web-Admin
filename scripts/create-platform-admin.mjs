// Creates (or re-activates with a new password) a platform master-login account.
//
//   DIRECT_DATABASE_URL=... node scripts/create-platform-admin.mjs you@example.com
//
// The password is read from the PLATFORM_ADMIN_PASSWORD environment variable, or asked
// for interactively, and is stored only as an Argon2id hash. It is never printed.
import { createInterface } from "node:readline/promises";

import { hash } from "@node-rs/argon2";
import pg from "pg";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const url = process.env.DIRECT_DATABASE_URL;
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !url) {
  console.error("Usage: DIRECT_DATABASE_URL=... node scripts/create-platform-admin.mjs <email>");
  process.exit(1);
}

let password = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question("Password (at least 12 characters): ");
  rl.close();
}
if (password.length < 12) {
  console.error("Password must be at least 12 characters.");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const passwordHash = await hash(password, { memoryCost: 19456, timeCost: 2 });
  await client.query(
    `INSERT INTO auth.platform_users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, active = true`,
    [email, passwordHash],
  );
  console.log(`Master login ready for ${email}.`);
} finally {
  await client.end();
}
