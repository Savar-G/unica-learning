import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { findChromiumTestFiles } from "./run-tests.mjs";

test("the workbook sample CLI also needs a renderer for its check-only strict fit", () => {
  assert.ok(findChromiumTestFiles(process.cwd()).includes("src/lib/workbook-maya-operation-generated-chromium.test.ts"));
});

test("the renderer CLI keeps its measured CI shard weight", () => {
  const timings = JSON.parse(readFileSync(new URL("../.github/scripts/unit-timings.json", import.meta.url), "utf8"));
  assert.ok(timings["src/lib/workbook-maya-operation-generated-chromium.test.ts"] > 0);
});
