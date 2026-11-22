import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    include: ["db/tests/**/*.test.ts"],
    setupFiles: ["db/tests/setup.ts"],
    // The suite mutates a shared database (truncate + seed per test), so files and
    // tests must not interleave.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
