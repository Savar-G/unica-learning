import assert from "node:assert/strict";
import test from "node:test";
import UnitReceipt, { combine, digest, pack, trackedUnits, unitShards, unpack } from "./unit-receipts.mjs";
import { planShards } from "./unit-shards.mjs";

test("only a single active run uses spare workers", () => {
  assert.equal(unitShards("1").length, 12);
  for (const count of [undefined, "", "unknown", "0", "2", "12"]) assert.equal(unitShards(count).length, 8);
});

for (const plan of [unitShards("1"), unitShards("2")]) test(`all ${plan.length} shards must match the independent tracked inventory`, () => {
  const files = trackedUnits();
  const expected = digest(files);
  const shards = planShards(files, { shardCount: plan.length });
  const results = Object.fromEntries(shards.map(({ index, items }) =>
    ["shard_" + index, pack(items.map(file => [file, index]))]));
  const verify = outputs => combine(outputs, expected, plan);
  assert.deepEqual(Object.keys(verify(results)).sort(), files.sort());
  const first = unpack(results.shard_1);
  const replace = rows => verify({ ...results, shard_1: pack(rows) });
  assert.throws(() => replace(first.slice(1)), /differ/);
  assert.throws(() => replace([...first, first[0]]), /Duplicate/);
  assert.throws(() => replace([...first, ["extra.test.ts", 1]]), /differ/);
  assert.throws(() => replace([[first[0][0], -1]]), /Invalid/);
  assert.throws(() => replace([]), /Empty/);
  assert.throws(() => verify({ ...results, shard_2: "" }), /Missing/);
  assert.throws(() => verify({ ...results, shard_2: "corrupt" }));
  assert.throws(() => verify({ ...results, shard_13: results.shard_1 }), /exactly/);
  assert.throws(() => combine(results, expected, plan.slice(1)), /Invalid/);
  delete results["shard_" + plan.length];
  assert.throws(() => verify(results), /exactly/);
});

test("a collected module with every test skipped supplies no execution evidence", () => {
  const module = { state: () => "passed", relativeModuleId: "empty.test.ts", children: { *allTests() {} } };
  assert.throws(() => new UnitReceipt().onTestRunEnd([module], [], "passed"), /empty.test.ts/);
});
