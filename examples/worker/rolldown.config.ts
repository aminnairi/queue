import { defineConfig } from "rolldown";
import run from "@rollup/plugin-run";

export default defineConfig({
  input: {
    worker: "./src/worker.ts",
    client: "./src/client.ts",
  },
  external: ["node:sqlite", "node:crypto"],
  plugins: [process.env["ROLLDOWN_WATCH"] && run()],
  output: {
    dir: "dist",
  },
});
