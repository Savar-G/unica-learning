import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeImports, shortest } from "./placement-imports.mjs";

const HEAVY = [
  "src/lib/assessment/bank/",
  "src/lib/assessment/sample-bank.ts",
  "src/lib/assessment/skill-map/",
  "src/lib/maya/session.ts",
  "src/lib/workbook-curriculum/bc.ts",
];

const LIGHT = ["src/lib/assessment/bank/grades-6-7/helpers.ts"];

export const STAFF_ONLY = [
  "src/components/admin-maya-workbook.tsx",
  "src/components/admin-maya.tsx",
  "src/components/admin-parent-dashboard.tsx",
  "src/components/admin-parent-preview.tsx",
  "src/components/prepare-workbook.tsx",
  "src/components/workbook-comment-reviewer.tsx",
];

const directive = text => text.match(/^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use (client|server)["']/)?.[1];

export function checkClientImports(root, files, read = file => readFileSync(join(root, file), "utf8"), staffOnly = STAFF_ONLY) {
  const { known, edges } = runtimeImports(files, read);
  const directives = new Map();
  const directiveOf = file => {
    if (!directives.has(file)) directives.set(file, directive(read(file)));
    return directives.get(file);
  };
  const heavy = file => !LIGHT.includes(file) && HEAVY.some(path => file === path || (path.endsWith("/") && file.startsWith(path)));
  const sent = file => edges(file).filter(to => heavy(to) || directiveOf(to) !== "server");
  const code = [...known].filter(file => /\.[cm]?[jt]sx?$/.test(file));

  const violations = [];
  const reaches = new Set();
  for (const file of code.filter(entry => directiveOf(entry) === "client")) {
    const path = shortest([file], sent, (_, to) => heavy(to));
    if (!path) continue;
    reaches.add(file);
    if (!staffOnly.includes(file)) violations.push({ rule: "client-bundle", file,
      message: path.join(" -> ") + ". A browser would download that whole file. Move the small helper to its own file and import it from there, or use `import type`." });
  }
  for (const file of staffOnly) if (known.has(file) && !reaches.has(file)) violations.push({ rule: "client-bundle", file,
    message: file + " no longer needs its place in STAFF_ONLY of scripts/client-imports.mjs. Remove it from the list." });
  return violations;
}
