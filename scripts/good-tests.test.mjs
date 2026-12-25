import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const ROOT = new URL("../", import.meta.url);
const LIST = "docs/ci/good-tests.json";
const { files } = JSON.parse(readFileSync(new URL(LIST, ROOT), "utf8"));

function isRegistration(callee) {
  while (ts.isCallExpression(callee) && ts.isPropertyAccessExpression(callee.expression)) {
    if (!["each", "for", "skipIf", "runIf"].includes(callee.expression.name.text)) return false;
    callee = callee.expression.expression;
  }
  return ts.isIdentifier(callee) && (callee.text === "it" || callee.text === "test");
}

function titles(file) {
  const source = ts.createSourceFile(file, readFileSync(new URL(file, ROOT), "utf8"), ts.ScriptTarget.Latest, false);
  const found = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length >= 2 && isRegistration(node.expression)) {
      const title = node.arguments[0];
      if (ts.isStringLiteralLike(title)) found.add(title.text);
      else if (ts.isTemplateExpression(title)) found.add(title.head.text + title.templateSpans.map((span) => "${}" + span.literal.text).join(""));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("regression tests flagged in the CI and local failure review are still declared", () => {
  const missing = [];
  for (const [file, tests] of Object.entries(files)) {
    if (!existsSync(new URL(file, ROOT))) { missing.push(file); continue; }
    const found = titles(file);
    for (const title of Object.keys(tests)) if (!found.has(title)) missing.push(`${file}: ${title}`);
  }
  assert.deepEqual(missing, [], `Keep these regression tests, or update ${LIST} if you renamed or replaced one:\n${missing.join("\n")}`);
});
