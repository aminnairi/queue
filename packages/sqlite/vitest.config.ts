import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    pool: "forks",
    sequence: {
      shuffle: true,
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["**/*.ts"],
      exclude: ["**/*.test.ts", "**/vitest.config.ts", "**/dist/**"],
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
