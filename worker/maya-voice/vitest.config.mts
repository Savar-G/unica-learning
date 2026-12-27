import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { diskCache } from "../../scripts/vitest-disk-cache.mjs";

const cache = diskCache();

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: cache.plugins,
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) }, conditions: ["react-server"] },
  test: {
    experimental: cache.experimental,
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
    server: { deps: { inline: [/src\/lib/] } },
  },
});
