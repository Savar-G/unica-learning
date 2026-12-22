import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkGuides, checkInstructionFiles, checkUnreadDocs } from "./guide-links.mjs";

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

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), "guide-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

test("live docs cannot point to a deleted guide, while records and generated file names are left alone", t => {
  const root = repo(t, {
    "docs/pricing.md": "See `docs/gone.md`. A run writes `report.md`.",
    "docs/workbook-v2-levels/level-3/README.md": "[prep](../../prep.md)",
    "docs/workbook-v2-levels/level-3/shape-list.md": "From `docs/old-plan.md`.",
    "src/lib/bank/README.md": "See [the kit](kit.ts).",
    "src/lib/bank/kit.ts": "",
  });
  assert.deepEqual(checkGuides(root).map(v => v.message), [
    "docs/pricing.md points to missing docs/gone.md",
    "docs/workbook-v2-levels/level-3/README.md points to missing ../../prep.md",
  ]);
});

test("agent instructions live in the root AGENTS.md only", t => {
  const root = repo(t, {
    "AGENTS.md": "", "CLAUDE.md": "@AGENTS.md", "docs/facts.md": "", "node_modules/next/AGENTS.md": "",
    "src/AGENTS.md": "", "worker/CLAUDE.md": "", ".cursor/rules/style.mdc": "", ".cursorrules": "", ".github/copilot-instructions.md": "",
  });
  assert.deepEqual(checkInstructionFiles(root).map(v => v.file).sort(), [
    ".cursor/rules/style.mdc", ".cursorrules", ".github/copilot-instructions.md", "src/AGENTS.md", "worker/CLAUDE.md",
  ]);
});

test("a doc needs a reader: a script, a test, or a link from the README", t => {
  const root = repo(t, {
    "README.md": "[launch](docs/launch.md)",
    "docs/launch.md": "", "docs/facts.md": "", "docs/orphan.md": "", "docs/levels/notes.md": "",
    "src/lib/facts.test.ts": 'readFileSync("docs/facts.md")',
    "scripts/guard.test.mjs": '"docs/orphan.md"',
  });
  assert.deepEqual(checkUnreadDocs(root).map(v => v.file), ["docs/orphan.md"]);
});

test("the command that documentation-only CI runs fails on every doc rule", t => {
  const cli = fileURLToPath(new URL("./guide-links.mjs", import.meta.url));
  const run = (files) => spawnSync(process.execPath, [cli], { cwd: repo(t, files), encoding: "utf8" });
  assert.equal(run({ "README.md": "[launch](docs/launch.md)", "docs/launch.md": "" }).status, 0);
  for (const file of ["docs/orphan.md", "docs/AGENTS.md"]) {
    const { status, stderr } = run({ [file]: "" });
    assert.equal(status, 1, file);
    assert.match(stderr, new RegExp(file));
  }
});
