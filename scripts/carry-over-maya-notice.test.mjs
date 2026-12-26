import assert from "node:assert/strict";
import { test } from "node:test";
import { liveNotice, readArgs } from "./carry-over-maya-notice.mjs";

const ID = "11111111-1111-4111-8111-111111111111";
const ASKED = "2026-12-19T14:05:00-08:00";
const list = (text) => () => text;

test("counts by default and writes only with the expected number", () => {
  assert.deepEqual(readArgs(["--off-none"]), { p_off: [], p_apply: false });
  assert.deepEqual(readArgs(["--off-list", "f"], list(`${ID} ${ASKED}\n\n`)), { p_off: [{ parent: ID, asked_at: ASKED }], p_apply: false });
  assert.deepEqual(readArgs(["--off-none", "--apply", "--expect", "4"]), { p_off: [], p_apply: true, p_expect: 4 });
});

test("refuses a run that leaves out the list, the choice or the number", () => {
  for (const argv of [[], ["--apply", "--expect", "4"], ["--off-none", "--apply"], ["--off-none", "--expect", "4"],
    ["--off-none", "--apply", "--expect", "four"], ["--off-none", "--off-list", "f"]]) {
    assert.throws(() => readArgs(argv, list(`${ID} ${ASKED}`)), /Usage/, argv.join(" "));
  }
});

test("refuses an empty list, or a line without a parent ID and a past time with its time zone", () => {
  assert.throws(() => readArgs(["--off-list", "f"], list("\n")), /empty/);
  for (const line of ["Parent Name", `Parent ${ASKED}`, ID, `${ID} yesterday`, `${ID} 2026-12-19`, `${ID} 2026-12-19T14:05:00`, `${ID} 2026-13-40T14:05:00Z`, `${ID} ${ASKED} ${ID}`,
    `${ID} ${new Date(Date.now() + 60_000).toISOString()}`]) {
    assert.throws(() => readArgs(["--off-list", "f"], list(`${ID} ${ASKED}\n${line}`)), /Line 2/, line);
  }
});

test("asks the live site which notice it uses, and stops when it cannot show a carried-over family", async () => {
  const site = (body, status = 200) => async (url) => {
    assert.equal(url, "https://unicalearning.com/api/account/maya-notice");
    return new Response(body, { status });
  };
  assert.equal(await liveNotice(site('{"version":"2026-12-22","carriedOver":true}')), "2026-12-22");
  for (const old of [site("", 405), site("", 404), site("<html>"), site('{"version":"2026-12-22"}'), site('{"carriedOver":true}'), site("", 500)]) {
    await assert.rejects(liveNotice(old), /Release the agreement change first/);
  }
});
