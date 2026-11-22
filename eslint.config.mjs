import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Tenant context is established by `withSession()` in src/db/client.ts, which
  // owns the only pool. Importing `pg` (or a driver-bound drizzle factory) anywhere
  // else would allow a second connection path that skips that context, so it is
  // blocked outside src/db. Tests are exempt: they legitimately need raw clients to
  // seed fixtures as the owner and to assert catalog state.
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/db/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "pg",
              message:
                "Import pg only inside src/db. Use withSession() from @/db so tenant context is established.",
            },
          ],
          patterns: [
            {
              group: ["drizzle-orm/node-postgres", "drizzle-orm/node-postgres/*"],
              message:
                "Create database clients only inside src/db. Use withSession() from @/db so tenant context is established.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
