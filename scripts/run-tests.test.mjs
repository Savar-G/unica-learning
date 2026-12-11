import assert from "node:assert/strict";
import test from "node:test";
import { findChromiumTestFiles } from "./run-tests.mjs";

test("the workbook sample CLI also needs a renderer for its check-only strict fit", () => {
  assert.ok(findChromiumTestFiles(process.cwd()).includes("src/lib/workbook-maya-operation-generated-chromium.test.ts"));
});
