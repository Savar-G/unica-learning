import assert from "node:assert/strict";
import { test } from "node:test";
import { readArgs } from "./carry-over-maya-notice.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
const list = (text) => () => text;

test("counts by default and writes only with the expected number", () => {
  assert.deepEqual(readArgs(["--off-none"]), { p_off: [], p_apply: false });
  assert.deepEqual(readArgs(["--off-list", "f"], list(`${ID}\n`)), { p_off: [ID], p_apply: false });
  assert.deepEqual(readArgs(["--off-none", "--apply", "--expect", "4"]), { p_off: [], p_apply: true, p_expect: 4 });
});

test("refuses a run that leaves out the list, the choice or the number", () => {
  for (const argv of [[], ["--apply", "--expect", "4"], ["--off-none", "--apply"], ["--off-none", "--expect", "4"],
    ["--off-none", "--apply", "--expect", "four"], ["--off-none", "--off-list", "f"]]) {
    assert.throws(() => readArgs(argv, list(ID)), /Usage/, argv.join(" "));
  }
});

test("refuses an empty list or anything that is not a parent ID", () => {
  assert.throws(() => readArgs(["--off-list", "f"], list("\n")), /empty/);
  assert.throws(() => readArgs(["--off-list", "f"], list("Parent Name")), /only parent IDs/);
});
