import { defineConfig } from "rolldown";

export default defineConfig({
  input: "./index.ts",
  external: ["@aminnairi/queue", "node:sqlite", "node:crypto"],
  output: {
    file: "dist/index.js"
  },
});
