import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import { checkClientImports, STAFF_ONLY } from "./client-imports.mjs";
import { runtimeImports, shortest } from "./placement-imports.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function check(files, staffOnly = []) {
  return checkClientImports(".", Object.keys(files), file => files[file], staffOnly);
}

const bank = {
  "src/lib/assessment/index.ts": 'export { BANK } from "./bank"; export { isUuid } from "../uuid";',
  "src/lib/assessment/bank/index.ts": "export const BANK = [];",
  "src/lib/uuid.ts": "export const isUuid = () => true;",
};

test("no family page sends the question bank, the curriculum or the tutor's instructions to the browser", () => {
  const files = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(root.length).replaceAll("\\", "/"));
  assert.deepEqual(checkClientImports(root, files), []);
  assert.deepEqual(STAFF_ONLY.filter(file => !files.includes(file)), []);
  const { known, edges } = runtimeImports(files, file => readFileSync(join(root, file), "utf8"));
  assert.deepEqual([...known].filter(file => file.endsWith("/page.tsx") && shortest([file], edges, (_, to) => to === "src/components/workbook-comment-reviewer.tsx")),
    ["src/app/(product)/admin/workbooks/runs/[id]/page.tsx"], "only the draft page may load the comment reviewer, which brings the whole curriculum");
});

test("a client component that takes a small helper through the bank's barrel fails with the shortest path", () => {
  const [problem, ...rest] = check({ ...bank,
    "src/components/visits.tsx": '"use client";\nimport { track } from "@/lib/activity";',
    "src/lib/activity.ts": 'import { isUuid } from "@/lib/assessment"; export const track = isUuid;',
  });
  assert.deepEqual(rest, []);
  assert.equal(problem.rule, "client-bundle");
  assert.equal(problem.file, "src/components/visits.tsx");
  assert.match(problem.message, /visits\.tsx -> src\/lib\/activity\.ts -> src\/lib\/assessment\/index\.ts -> src\/lib\/assessment\/bank\/index\.ts/);
});

test("the small file, a type import, a server action and a server component all pass", () => {
  assert.deepEqual(check({ ...bank,
    "src/components/visits.tsx": '"use client";\nimport { isUuid } from "@/lib/uuid"; import type { BANK } from "@/lib/assessment"; import { save } from "@/app/actions";',
    "src/app/actions.ts": '"use server";\nimport { BANK } from "@/lib/assessment"; export async function save() { return BANK; }',
    "src/app/page.tsx": 'import { BANK } from "@/lib/assessment"; import "@/components/visits";',
    "src/components/visits.test.ts": '"use client";\nimport { BANK } from "@/lib/assessment";',
  }), []);
});

test("a late import still counts, and so do the curriculum, the skill list and the tutor's instructions", () => {
  for (const file of ["workbook-curriculum/bc.ts", "assessment/skill-map/kit.ts", "assessment/sample-bank.ts", "maya/session.ts"]) {
    const [problem] = check({
      "src/components/late.tsx": `// first\n'use client'\nexport const load = () => import("@/lib/${file.slice(0, -3)}");`,
      ["src/lib/" + file]: "",
    });
    assert.equal(problem?.file, "src/components/late.tsx", file);
  }
});

test("a staff component may be listed, and must leave the list when it no longer needs it", () => {
  const staff = "src/components/admin-bank.tsx";
  const files = { ...bank, [staff]: '"use client";\nimport { BANK } from "@/lib/assessment";' };
  assert.deepEqual(check(files, [staff]), []);
  files[staff] = '"use client";\nimport { isUuid } from "@/lib/uuid";';
  assert.match(check(files, [staff])[0].message, /no longer needs its place/);
});
