import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { editProblems, lostBackslashes, rawTypeCheck, unfinished } from "./claude-hook.mjs";

const PAIR = String.fromCharCode(92).repeat(2);

test("an inline script that Windows would break is refused before it runs", () => {
  const script = `python - <<'EOF'\nprint("a${PAIR}b")\nEOF`;
  assert.match(lostBackslashes(script, "win32"), /Write tool/);
  assert.equal(lostBackslashes(script, "darwin"), null);
  assert.equal(lostBackslashes(`grep "a${PAIR}b" file`, "win32"), null);
  assert.equal(lostBackslashes("python run.py", "win32"), null);
});

test("a type check outside the shared queue is refused", () => {
  for (const command of ["npx tsgo --noEmit", "npx --no-install tsc -p tsconfig.json", "cd app && ./node_modules/.bin/tsgo", "node_modules\\.bin\\tsgo.cmd --noEmit", "npx tsgo --noEmit 2>&1 | head"]) assert.match(rawTypeCheck(command), /npm run typecheck/, command);
  for (const command of ["npm run typecheck", "npx tsgo --version", "grep -rn tsgo scripts", "git log -S tsc"]) assert.equal(rawTypeCheck(command), null, command);
});

test("an edit past the line limit or with a comment is reported at once", async () => {
  const root = mkdtempSync(join(tmpdir(), "claude-hook-"));
  try {
    mkdirSync(join(root, "scripts"), { recursive: true });
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "scripts/repo-guard-baseline.json"), JSON.stringify({ maxLines: { "src/big.ts": 5 }, maxLinesDefault: 3 }));
    writeFileSync(join(root, "src/ok.ts"), "export const a = \"https://x.test\";\n");
    writeFileSync(join(root, "src/long.ts"), "a;\n".repeat(4));
    writeFileSync(join(root, "src/big.ts"), "a;\n".repeat(4));
    writeFileSync(join(root, "src/noted.ts"), "a;\nb; // why\n");
    assert.deepEqual(await editProblems("src/ok.ts", root), []);
    assert.match((await editProblems("src/long.ts", root))[0], /5 lines and the limit is 3/);
    assert.deepEqual(await editProblems("src/big.ts", root), []);
    assert.match((await editProblems(join(root, "src/noted.ts"), root))[0], /comments on line 2/);
    assert.deepEqual(await editProblems("README.md", root), []);
    assert.deepEqual(await editProblems("src/gone.ts", root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("work left with a problem is reported when the agent stops, however it was written", async () => {
  const root = mkdtempSync(join(tmpdir(), "claude-hook-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.test", "-c", "core.hooksPath=none", ...args], { cwd: root });
  try {
    git("init", "-q");
    mkdirSync(join(root, "src/components"), { recursive: true });
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, "scripts/repo-guard-baseline.json"), "{}");
    writeFileSync(join(root, "src/old.ts"), "a; // committed before\n");
    writeFileSync(join(root, "src/kept.ts"), "a;\n");
    git("add", "-A");
    git("commit", "-qm", "start");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    assert.deepEqual(await unfinished(root), []);
    writeFileSync(join(root, "src/kept.ts"), "a; // new\n");
    writeFileSync(join(root, "src/new.ts"), "b;\n".repeat(700));
    const problems = await unfinished(root);
    assert.equal(problems.length, 2);
    assert.match(problems[0], /kept\.ts has comments/);
    assert.match(problems[1], /new\.ts has 701 lines/);
    writeFileSync(join(root, "src/components/card.css"), ".card { text-transform: uppercase; }\n");
    assert.match((await unfinished(root)).at(-1), /card\.css:1 .*sentence case/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the hook stays silent when there is nothing to say", () => {
  const input = JSON.stringify({ hook_event_name: "PreToolUse", tool_input: { command: "git status" } });
  assert.equal(execFileSync(process.execPath, ["scripts/claude-hook.mjs"], { input, encoding: "utf8" }), "");
});
