import assert from "node:assert/strict";
import test from "node:test";
import UnitReceipt, { combine, digest, pack, trackedUnits, unpack } from "./unit-receipts.mjs";
import { planShards } from "./unit-shards.mjs";

test("the executed partition must match the independent tracked inventory", () => {
  const files = trackedUnits();
  const expected = digest(files);
  const shards = planShards(files, { shardCount: 8 });
  const results = Object.fromEntries(shards.map(({ index, items }) =>
    ["shard_" + index, pack(items.map(file => [file, index]))]));
  assert.deepEqual(Object.keys(combine(results, expected)).sort(), files.sort());
  const first = unpack(results.shard_1);
  const replace = rows => combine({ ...results, shard_1: pack(rows) }, expected);
  assert.throws(() => replace(first.slice(1)), /differ/);
  assert.throws(() => replace([...first, first[0]]), /Duplicate/);
  assert.throws(() => replace([...first, ["extra.test.ts", 1]]), /differ/);
  assert.throws(() => replace([[first[0][0], -1]]), /Invalid/);
  assert.throws(() => replace([]), /Empty/);
  assert.throws(() => combine({ ...results, shard_2: "" }, expected), /Missing/);
  assert.throws(() => combine({ ...results, shard_2: "corrupt" }, expected));
  assert.throws(() => combine({ ...results, shard_9: results.shard_1 }, expected), /eight/);
});

test("a collected module with every test skipped supplies no execution evidence", () => {
  const module = { state: () => "passed", relativeModuleId: "empty.test.ts", children: { *allTests() {} } };
  assert.throws(() => new UnitReceipt().onTestRunEnd([module], [], "passed"), /empty.test.ts/);
});
