import { fileURLToPath } from "node:url"

import { defineConfig } from "vitest/config"

// Standalone config for the golden-dataset eval harness; keeps app `@/` alias.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("..", import.meta.url)),
    },
  },
  test: {
    include: ["eval/**/*.test.ts"],
    testTimeout: 1_800_000,
    hookTimeout: 1_800_000,
    pool: "forks",
    maxWorkers: 1,
  },
})
