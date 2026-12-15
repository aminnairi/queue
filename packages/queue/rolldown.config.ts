import { defineConfig } from "rolldown";

export default defineConfig({
  platform: "neutral",
  input: "./index.ts",
  external: ["node:sqlite", "node:crypto"],
  output: {
    file: "dist/index.js"
  },
});
