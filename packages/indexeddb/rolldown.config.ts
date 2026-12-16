import { defineConfig } from "rolldown";

export default defineConfig({
  platform: "neutral",
  input: "./index.ts",
  external: ["@aminnairi/queue"],
  output: {
    file: "dist/index.js"
  },
});
