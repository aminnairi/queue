import { defineConfig } from "rolldown";

export default defineConfig({
  input: {
    worker: "./src/worker.ts",
    client: "./src/client.ts",
  },
  external: ["node:sqlite", "node:crypto"],
  output: {
    dir: "dist",
  },
});
