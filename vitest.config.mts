import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

// External (Vitest): --shard assigns whole test files rather than individual tests, requiring a custom sequencer to split the 1,000-seed suite across shards.
class ShapeSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const suite = files.find((file) => file.moduleId.endsWith("/workbook-v2/testing/registered-shapes.test.ts"));
    if (!suite) return super.shard(files);
    suite.project.provide("shapeShard", this.ctx.config.shard!);
    return [...await super.shard(files.filter((file) => file !== suite)), suite];
  }
}

export default defineConfig({
  cacheDir: process.env.GITHUB_ACTIONS === "true" ? undefined : ".vitest-local",
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
    sequence: { sequencer: ShapeSequencer },
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/lib/testing/vitest-setup.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
