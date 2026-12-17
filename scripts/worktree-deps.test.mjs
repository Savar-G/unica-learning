import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { ensureWorktreeDeps, findDonorWorktree, lockfileHash, withDirLock } from "./worktree-deps.mjs";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "worktree-deps-test-"));
}

function makeWorktree(root, name, lockContent, { withNodeModules = false } = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  if (lockContent !== null) writeFileSync(join(dir, "package-lock.json"), lockContent);
  if (withNodeModules) {
    ensureWorktreeDeps(dir, { install: true, candidates: [], lockDir: join(root, "fixture.lock"), installFn: fakeInstall });
  }
  return dir;
}

test("the installer launches the platform npm command and reports its exit code", t => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = makeWorktree(root, "fresh checkout", "{}");
  const windows = process.platform === "win32";
  writeFileSync(join(root, windows ? "npm.cmd" : "npm"), windows
    ? "@echo %*\r\n@exit /b 42\r\n"
    : '#!/bin/sh\necho "$@"\nexit 42\n', { mode: 0o755 });
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./worktree-deps.mjs", import.meta.url)), "--install"], {
    cwd, encoding: "utf8", env: { PATH: root + delimiter + process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /ci --no-audit --no-fund/);
  assert.match(result.stderr, /npm ci failed with exit code 42/);
});

test("symlinks node_modules from a sibling worktree when package-lock.json SHA-256 matches", () => {
  const root = makeTempDir();
  try {
    const lock = '{"lockfileVersion":3,"name":"test","v":1}\n';
    const donor = makeWorktree(root, "wt-donor", lock, { withNodeModules: true });
    const fresh = makeWorktree(root, "wt-fresh", lock);

    const res = ensureWorktreeDeps(fresh, { candidates: [donor, fresh] });
    assert.equal(res.action, "symlinked");
    assert.equal(res.target, join(realpathSync(donor), "node_modules"));
    assert.equal(lstatSync(join(fresh, "node_modules")).isSymbolicLink(), true);
    assert.equal(readlinkSync(join(fresh, "node_modules")), join(realpathSync(donor), "node_modules"));

    // Second run is an idempotent no-op.
    const second = ensureWorktreeDeps(fresh, { candidates: [donor, fresh] });
    assert.deepEqual({ action: second.action, reason: second.reason }, { action: "noop", reason: "already-linked" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("skips donors whose package-lock.json differs and never runs npm ci in hook mode", () => {
  const root = makeTempDir();
  try {
    const donor = makeWorktree(root, "wt-old", '{"v":1}\n', { withNodeModules: true });
    const fresh = makeWorktree(root, "wt-new", '{"v":2}\n');
    let installed = false;

    const res = ensureWorktreeDeps(fresh, {
      install: false,
      candidates: [donor, fresh],
      installFn: () => { installed = true; },
    });
    assert.deepEqual(res, { action: "skipped", reason: "no-matching-donor" });
    assert.equal(installed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("replaces a stale or broken symlink when the lockfile changes", () => {
  const root = makeTempDir();
  try {
    const oldDonor = makeWorktree(root, "wt-v1", '{"v":1}\n', { withNodeModules: true });
    const newDonor = makeWorktree(root, "wt-v2", '{"v":2}\n', { withNodeModules: true });
    const wt = makeWorktree(root, "wt-cur", '{"v":2}\n');
    symlinkSync(join(oldDonor, "node_modules"), join(wt, "node_modules"), "dir");

    const res = ensureWorktreeDeps(wt, { candidates: [oldDonor, newDonor, wt] });
    assert.equal(res.action, "symlinked");
    assert.equal(res.target, join(realpathSync(newDonor), "node_modules"));
    assert.equal(findDonorWorktree(wt, [oldDonor], lockfileHash(wt)), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("install mode serializes with an atomic lock, recovers stale dead-PID locks, and re-checks siblings", () => {
  const root = makeTempDir();
  try {
    const lockDir = join(root, "shared.lock");
    // Simulate a crashed process leaving a stale lock behind.
    mkdirSync(lockDir);
    writeFileSync(join(lockDir, "owner.json"), JSON.stringify({ pid: 999_999_999, createdAt: 0 }));

    const wt = makeWorktree(root, "wt-install", '{"v":3}\n');
    let installCalls = 0;
    const res = ensureWorktreeDeps(wt, {
      install: true,
      candidates: [wt],
      lockDir,
      installFn: (dir) => {
        installCalls++;
        fakeInstall(dir);
      },
    });
    assert.equal(res.action, "installed");
    assert.equal(installCalls, 1);

    // Direct lock helper cleans up after itself even on error.
    assert.throws(() => withDirLock(lockDir, () => { throw new Error("boom"); }), /boom/);
    assert.equal(withDirLock(lockDir, () => "ok"), "ok");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function installedFixture(root, name) {
  const dir = makeWorktree(root, name, '{"lockfileVersion":3}\n');
  ensureWorktreeDeps(dir, { install: true, lockDir: join(root, "fixture.lock"), candidates: [], installFn: fakeInstall });
  return dir;
}

function fakeInstall(dir) {
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.package-lock.json"), '{"packages":{}}');
}

test("a changed root lock cannot certify an old install, locally or through a symlink", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const donor = installedFixture(root, "donor");
  const borrower = makeWorktree(root, "borrower", '{"lockfileVersion":3}\n');
  assert.equal(ensureWorktreeDeps(borrower, { candidates: [donor] }).action, "symlinked");
  for (const dir of [donor, borrower]) writeFileSync(join(dir, "package-lock.json"), '{"changed":true}');
  assert.equal(ensureWorktreeDeps(donor, { candidates: [] }).action, "skipped");
  assert.ok(lstatSync(join(donor, "node_modules")).isDirectory());
  assert.equal(ensureWorktreeDeps(borrower, { candidates: [donor] }).action, "skipped");
  assert.equal(lstatSync(join(borrower, "node_modules"), { throwIfNoEntry: false }), undefined);
  const options = { install: true, candidates: [], lockDir: join(root, "fixture.lock"), installFn: fakeInstall };
  assert.equal(ensureWorktreeDeps(donor, options).action, "installed");
  assert.equal(ensureWorktreeDeps(donor, options).reason, "already-installed");
  assert.equal(ensureWorktreeDeps(borrower, { candidates: [donor] }).action, "symlinked");
});

test("missing, corrupt, incompatible or superseded install metadata prevents reuse", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const borrower = makeWorktree(root, "target", '{"lockfileVersion":3}\n');
  for (const key of ["missing", "corrupt", "abi", "arch", "platform", "installedLock"]) {
    const dir = installedFixture(root, key);
    const stamp = join(dir, "node_modules/.worktree-install.json");
    if (key === "missing") rmSync(stamp, { force: true });
    else if (key === "corrupt") writeFileSync(stamp, "{");
    else if (key === "installedLock") writeFileSync(join(dir, "node_modules/.package-lock.json"), "{}");
    else writeFileSync(stamp, JSON.stringify({ ...JSON.parse(readFileSync(stamp, "utf8")), [key]: "different" }));
    assert.equal(findDonorWorktree(borrower, [dir], lockfileHash(borrower)), null, key);
    assert.equal(ensureWorktreeDeps(dir, { candidates: [] }).action, "skipped", key);
  }
});

test("a failed install or a lockfile changed during install never produces a donor", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const mode of ["throw", "changed"]) {
    const dir = makeWorktree(root, mode, "{}");
    assert.throws(() => ensureWorktreeDeps(dir, { install: true, lockDir: join(root, "fixture.lock"), candidates: [], installFn(d) {
      fakeInstall(d);
      if (mode === "throw") throw new Error("failed");
      writeFileSync(join(d, "package-lock.json"), '{"changed":true}');
    } }));
    assert.equal(ensureWorktreeDeps(dir, { candidates: [] }).action, "skipped");
  }
});

test("an older lock with a live owner cannot be taken over", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => withDirLock(join(root, "lock"), () => withDirLock(join(root, "lock"), () => {}, {
    staleMs: 0, pollMs: 2, timeoutMs: 25,
  })), /Timed out/);
});

test("checkout warns about a matching pre-receipt link without breaking it or certifying a new link", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const donor = makeWorktree(root, "donor", "{}");
  fakeInstall(donor);
  const target = makeWorktree(root, "target", "{}");
  const nm = join(target, "node_modules");
  symlinkSync(join(donor, "node_modules"), nm, "dir");
  const hook = spawnSync(process.execPath, [fileURLToPath(new URL("./worktree-deps.mjs", import.meta.url)), "--hook"], { cwd: target, encoding: "utf8" });
  assert.equal(hook.status, 0);
  assert.match(hook.stderr, /npm run worktree:deps/);
  assert.ok(lstatSync(nm).isSymbolicLink());
  assert.equal(findDonorWorktree(target, [donor], lockfileHash(target)), null);
});

test("checkout skips a busy installer and holds its lock from donor selection through linking", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const donor = installedFixture(root, "donor");
  const target = makeWorktree(root, "target", '{"lockfileVersion":3}\n');
  const link = join(target, "node_modules");
  const lockDir = join(root, "shared.lock");
  withDirLock(lockDir, () => {
    const result = ensureWorktreeDeps(target, { lockDir, candidates: [donor], timeoutMs: 0 });
    assert.deepEqual(result, { action: "skipped", reason: "install-busy" });
    assert.equal(lstatSync(link, { throwIfNoEntry: false }), undefined);
  });
  const result = ensureWorktreeDeps(target, { lockDir, candidates() {
    assert.throws(() => withDirLock(lockDir, () => {}, { timeoutMs: 0 }), /Timed out/);
    return [donor];
  } });
  assert.equal(result.action, "symlinked");
  assert.equal(realpathSync(link), realpathSync(join(donor, "node_modules")));
  assert.equal(lstatSync(lockDir, { throwIfNoEntry: false }), undefined);
});

test("the checkout hook warns and returns immediately when Git's shared lock is held", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = makeWorktree(root, "target", "{}");
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1" };
  assert.equal(spawnSync("git", ["init", "-q"], { cwd, env }).status, 0);
  const lock = join(cwd, ".git/unica-npm-ci.lock");
  withDirLock(lock, () => {
    const hook = spawnSync(process.execPath, [fileURLToPath(new URL("./worktree-deps.mjs", import.meta.url)), "--hook"], {
      cwd, env, encoding: "utf8", timeout: 5000,
    });
    assert.equal(hook.status, 0);
    assert.match(hook.stderr, /Shared lock busy.*npm run worktree:deps/);
    assert.equal(JSON.parse(readFileSync(join(lock, "owner.json"), "utf8")).pid, process.pid);
  });
});

test("an explicit refresh cannot replace a real install while another worktree links to it", (t) => {
  const root = makeTempDir();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const donor = makeWorktree(root, "donor", "{}");
  fakeInstall(donor);
  const target = makeWorktree(root, "target", "{}");
  symlinkSync(join(donor, "node_modules"), join(target, "node_modules"), "dir");
  const options = { install: true, candidates: [donor, target], lockDir: join(root, "fixture.lock"), installFn: fakeInstall };
  assert.throws(() => ensureWorktreeDeps(donor, options), /linked.*worktree/i);
  assert.equal(ensureWorktreeDeps(target, options).action, "installed");
  assert.equal(ensureWorktreeDeps(donor, options).action, "installed");
});
