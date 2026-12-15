import assert from "node:assert/strict";
import test from "node:test";
import { checkPlacementImports } from "./placement-imports.mjs";

function check(files) {
  return checkPlacementImports(".", Object.keys(files), file => files[file]);
}

test("v2 placement reports the shortest path through a barrel and a dynamic import", () => {
  const [problem] = check({
    "src/lib/assessment-v2/engine.ts": 'import "../long"; import("@/lib/barrel");',
    "src/lib/long.ts": 'export * from "./barrel";',
    "src/lib/barrel/index.ts": 'export { score } from "../assessment/session.js";',
    "src/lib/assessment/session.ts": "",
  });
  assert.equal(problem.rule, "placement-boundary");
  assert.match(problem.message, /engine.ts -> src\/lib\/barrel\/index.ts -> src\/lib\/assessment\/session.ts/);
  assert.match(problem.message, /cutover/);
});

test("type dependencies are erased while mixed imports close a runtime cycle", () => {
  const files = {
    "src/lib/decision-client.ts": 'import "./decision-price";',
    "src/lib/decision-price.ts": 'import type { A } from "./decision-client"; export { type B } from "./decision-client"; type X = import("./decision-client").X;',
  };
  assert.deepEqual(check(files), []);
  files["src/lib/decision-price.ts"] += 'import { type C, DecisionError } from "./decision-client";';
  assert.equal(check(files)[0].rule, "runtime-cycle");
});

test("the v2 engine cannot reach legacy assessment through directory or emitted extension imports", () => {
  for (const [target, file] of [["../shared", "shared/index.js"], ["../shared.cjs", "shared.cts"], ["../shared", "shared/index.mts"], ["../shared", "shared.jsx"]]) {
    const [problem] = check({
      "src/lib/assessment-v2/steps.ts": "import " + JSON.stringify(target),
      ["src/lib/" + file]: 'export * from "@/lib/assessment";',
      "src/lib/assessment/index.ts": "",
    });
    assert.equal(problem?.rule, "placement-boundary", file);
  }
});

test("reading completed profiles must not load the assessment session or question selector", () => {
  for (const entry of ["profile", "anonymous-copy"]) {
    for (const target of ["adaptive", "session"]) {
      const [problem] = check({
        [`src/lib/assessment/${entry}.ts`]: 'import "./helper";',
        "src/lib/assessment/helper.ts": `export * from "./${target}";`,
        [`src/lib/assessment/${target}.ts`]: "",
      });
      assert.equal(problem?.rule, "assessment-read-boundary");
      assert.ok(problem.message.includes(entry + ".ts") && problem.message.includes(target + ".ts"));
    }
  }
});
