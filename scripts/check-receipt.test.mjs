import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { verifiedRun } from "./check-receipt.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "check-receipt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, {cwd: root, encoding: "utf8"}).trim();
  const write = (path, content) => writeFileSync(join(root, path), content);
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  write(".gitignore", "node_modules/\n");
  write("code", "one");
  mkdirSync(join(root, "node_modules"));
  const install = () => write("node_modules/.package-lock.json", "{}");
  install();
  git("add", ".");
  git("commit", "-qm", "one");
  const head = git("rev-parse", "HEAD");
  const moveBase = () => git("update-ref", "refs/remotes/origin/main", "HEAD");
  moveBase();
  git("commit", "--allow-empty", "-qm", "two");
  const push = `refs/heads/main ${git("rev-parse", "HEAD")} refs/heads/main ${head}\n`;
  const check = (stdin, run = () => ({ok:true}), now = 100) =>
    verifiedRun({ root, stdin, run, now: () => now, env: {} });
  return { root, git, check, write, push, moveBase };
}

test("only one push of the verified clean checkout can reuse its recent success", async t => {
  const { check, push } = fixture(t);
  const unexpected = () => assert.fail("duplicated verification");
  assert.ok((await check()).ok);
  assert.equal(await check(push, unexpected), null);
  assert.ok((await check(push)).ok);
  await check();
  assert.ok((await check(push, undefined, 3600101)).ok);
  await check();
  assert.ok((await check(push.replace(/ [a-f0-9]{40} /, " " + "1".repeat(40) + " "))).ok);
  await check();
  assert.ok((await check(push + push)).ok);
});

test("checks that passed before a commit count for pushing the same files", async t => {
  const { root, git, check, write, moveBase } = fixture(t);
  const unexpected = () => assert.fail("duplicated verification");
  const push = () => `refs/heads/main ${git("rev-parse", "HEAD")} refs/heads/main ${"0".repeat(40)}\n`;
  const commit = () => { git("add", "."); git("commit", "-qm", "change"); };
  write("code", "two");
  write("added", "new file");
  await check();
  assert.equal(git("status", "--porcelain"), "M code\n?? added");
  commit();
  assert.equal(await check(push(), unexpected), null);

  write("code", "three");
  await check();
  write("code", "four");
  commit();
  assert.ok((await check(push())).ok);

  write("code", "five");
  write("left-out", "not committed");
  await check();
  git("commit", "-qam", "part");
  assert.ok((await check(push())).ok);

  rmSync(join(root, "left-out"));
  write("code", "six");
  await check();
  commit();
  moveBase();
  assert.ok((await check(push())).ok);
});

test("an edit made in the same instant as the last save to git is not missed", async t => {
  const { root, git, check, write } = fixture(t);
  const instant = 1_700_000_000.5;
  const stamp = path => utimesSync(join(root, path), instant, instant);
  git("config", "core.trustctime", "false");
  stamp("code");
  git("add", "code");
  write("code", "two");
  stamp("code");
  stamp(".git/index");
  await check();
  git("commit", "-qam", "same instant");
  assert.equal(git("show", "HEAD:code"), "two");
  const push = `refs/heads/main ${git("rev-parse", "HEAD")} refs/heads/main ${"0".repeat(40)}\n`;
  assert.equal(await check(push, () => assert.fail("duplicated verification")), null);
});

test("dirty, failed, changed during validation, reinstalled and updated base all repeat checks", async t => {
  const { root, git, check, write, push, moveBase } = fixture(t);
  await check();
  write("scratch", "extra");
  assert.ok((await check(push)).ok);
  rmSync(join(root, "scratch"));
  await check();
  await check(undefined, () => ({ ok: false }));
  assert.ok((await check(push)).ok);
  await check(undefined, () => { write("code", "two"); return {ok:true}; });
  git("restore", "code");
  assert.ok((await check(push)).ok);
  await check();
  write("node_modules/.package-lock.json", "{ }");
  assert.ok((await check(push)).ok);
  await check();
  moveBase();
  assert.ok((await check(push)).ok);
});
