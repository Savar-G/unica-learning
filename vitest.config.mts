import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const ENGINE_PATH = "/src/lib/workbook-v2/";
const ENGINE_SHARD_BY_FILE = new Map([
  ["notation.test.ts", 3],
  ["checks/book-checks.test.ts", 1],
  ["layout/full-width-math.test.ts", 4],
]);

class ShapeSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const suite = files.find((file) => file.moduleId.endsWith("/workbook-v2/testing/registered-shapes.test.ts"));
    if (!suite) return super.shard(files);
    const shard = this.ctx.config.shard!;
    // External (Vitest): file-level shards need a custom sequencer to split the registration suite across runners.
    suite.project.provide("shapeShard", shard);
    const remaining = files.filter((file) => file !== suite);
    if (shard.count !== 4 || !remaining.every((file) => file.moduleId.includes(ENGINE_PATH))) {
      return [...await super.shard(remaining), suite];
    }

    const assigned = (file: TestSpecification) =>
      ENGINE_SHARD_BY_FILE.get(file.moduleId.slice(file.moduleId.lastIndexOf(ENGINE_PATH) + ENGINE_PATH.length));
    const defaultFiles = await super.shard(remaining.filter((file) => assigned(file) === undefined));
    return [...defaultFiles, ...remaining.filter((file) => assigned(file) === shard.index), suite];
  }
}

export default defineConfig({
  cacheDir: process.env.GITHUB_ACTIONS === "true" ? undefined : ".vitest-local",
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    maxWorkers: process.env.GITHUB_ACTIONS === "true" ? undefined : 2,
    sequence: { sequencer: ShapeSequencer },
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
