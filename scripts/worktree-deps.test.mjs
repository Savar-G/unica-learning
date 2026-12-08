import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules/.package-lock.json"), lockContent ?? "{}");
  }
  return dir;
}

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
        mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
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
