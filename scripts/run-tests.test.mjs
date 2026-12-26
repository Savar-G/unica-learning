import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { findChromiumTestFiles, runsWholeSuite } from "./run-tests.mjs";

test("the workbook sample CLI also needs a renderer for its check-only strict fit", () => {
  assert.ok(findChromiumTestFiles(process.cwd()).includes("src/lib/workbook-maya-operation-generated-chromium.test.ts"));
});

test("the renderer CLI keeps its measured CI shard weight", () => {
  const timings = JSON.parse(readFileSync(new URL("../.github/scripts/unit-timings.json", import.meta.url), "utf8"));
  assert.ok(timings["src/lib/workbook-maya-operation-generated-chromium.test.ts"] > 0);
});

test("only an unfiltered local run counts as the whole suite", () => {
  for (const args of [["--run"], ["--unit"], ["--run", "--maxWorkers=2"], ["--run", "--maxWorkers", "2"], ["--run", "--reporter", "dot"]]) assert.equal(runsWholeSuite(args), true, args.join(" "));
  for (const args of [
    ["--run", "--all"], ["--run", "src/lib/blog.test.ts"], ["--unit", "src/lib/assessment-v2/"], ["--run", "--changed=origin/main"],
    ["--run", "--config", "worker/maya-voice/vitest.config.mts"], ["--chromium"],
  ]) assert.equal(runsWholeSuite(args), false, args.join(" "));
});
