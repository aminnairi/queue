import { defineConfig } from "rolldown";
import run from "@rollup/plugin-run";

export default defineConfig({
  input: "./src/index.ts",
  external: ["node:sqlite", "node:crypto"],
  plugins: [
    process.env["ROLLDOWN_WATCH"] && run()
  ],
  output: {
    file: "dist/index.js"
  },
});
