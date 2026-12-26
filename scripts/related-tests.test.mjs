import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { relatedTests } from "./related-tests.mjs";

test("related tests follow alias, dynamic, JSON and asset imports but not type-only imports", async t => {
  const root = mkdtempSync(join(tmpdir(), "related-tests-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    "docs/map.json": "{}",
    "src/core.ts": "export type Size = number; export const size = 1;",
    "src/page.tsx": 'import "./page.css"; import { size } from "@/core"; export const page = <p>{size}</p>;',
    "src/page.css": "p { color: red }",
    "src/alias.test.ts": 'import { page } from "@/page"; console.log(page);',
    "src/dynamic.test.ts": 'const load = () => import("./core"); load();',
    "src/json.test.ts": 'import map from "../docs/map.json"; console.log(map);',
    "src/types.test.ts": 'import type { Size } from "./core"; export const n: Size = 1;',
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  assert.deepEqual(await relatedTests(["src/core.ts"], root), ["src/alias.test.ts", "src/dynamic.test.ts"]);
  assert.deepEqual(await relatedTests(["src/page.css"], root), ["src/alias.test.ts"]);
  assert.deepEqual(await relatedTests(["docs/map.json", "src/types.test.ts"], root), ["src/json.test.ts", "src/types.test.ts"]);
  assert.deepEqual(await relatedTests(["src/gone.ts"], root), []);
});
