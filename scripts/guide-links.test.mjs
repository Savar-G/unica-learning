import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkGuides } from "./guide-links.mjs";

test("agent instructions and linked skills must name runnable npm scripts", t => {
  const root = mkdtempSync(join(tmpdir(), "guide-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skill = ".agents/skills/verify/SKILL.md";
  mkdirSync(join(root, ".agents/skills/verify"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { verify: "node check.mjs", sandbox: "bash sandbox.sh" } }));
  writeFileSync(join(root, "AGENTS.md"), "[Verify](" + skill + ") with `npm run verify`.");
  writeFileSync(join(root, skill), "Run `npm run verify`.");
  assert.deepEqual(checkGuides(root), []);
  writeFileSync(join(root, skill), "Run `npm run test:removed -- src/`.");
  const [failure] = checkGuides(root);
  assert.equal(failure?.file, skill);
  assert.match(failure.message, /npm run test:removed/);
  writeFileSync(join(root, skill), "npm run sandbox -- npm run test:removed\n");
  assert.deepEqual(checkGuides(root), [failure]);
});
