import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

// Vitest normally assigns whole files. The 1,000-seed checks divide their registrations
// across the engine shards instead, so no single runner has to generate every shape.
class ShapeSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const suite = files.find((file) => file.moduleId.endsWith("/workbook-v2/testing/registered-shapes.test.ts"));
    if (!suite) return super.shard(files);
    suite.project.provide("shapeShard", this.ctx.config.shard!);
    return [...await super.shard(files.filter((file) => file !== suite)), suite];
  }
}

export default defineConfig({
  // Linked worktrees can share node_modules, but each needs its own last failures.
  cacheDir: process.env.GITHUB_ACTIONS === "true" ? undefined : ".vitest-local",
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // The bank scans and board tests take a few seconds alone and can go past the 5 s default when several suites run at once.
  test: {
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
    sequence: { sequencer: ShapeSequencer },
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
