import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const ROOT = new URL("../", import.meta.url);
const LIST = "docs/ci/good-tests.json";
const { files } = JSON.parse(readFileSync(new URL(LIST, ROOT), "utf8"));

function titles(file) {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, ROOT), "utf8"), ts.ScriptTarget.Latest, false);
  const found = new Set();
  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) found.add(node.text);
    else if (ts.isTemplateExpression(node)) found.add(node.head.text + node.templateSpans.map((span) => "${}" + span.literal.text).join(""));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("every test that caught a real mistake is still in the suite", () => {
  const missing = [];
  for (const [file, tests] of Object.entries(files)) {
    if (!existsSync(new URL(file, ROOT))) { missing.push(file); continue; }
    if (tests === "all") continue;
    const found = titles(file);
    for (const title of Object.keys(tests)) if (!found.has(title)) missing.push(`${file}: ${title}`);
  }
  assert.deepEqual(missing, [], `These tests stopped a real mistake. Keep them, or update ${LIST} if you renamed or replaced one:\n${missing.join("\n")}`);
});
