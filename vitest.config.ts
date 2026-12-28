import { defineConfig } from "vitest/config";

/** Unit tests: fast, and with no network. */
export default defineConfig({
  test: { include: ["packages/*/src/**/*.test.ts"] },
});
