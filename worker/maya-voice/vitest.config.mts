import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) }, conditions: ["react-server"] },
  test: {
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
    server: { deps: { inline: [/src\/lib/] } },
  },
});
