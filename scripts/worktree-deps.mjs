#!/usr/bin/env node
/**
 * Lockfile-hashed worktree `node_modules` reuse and serialized `npm ci` guard.
 *
 * Prevents concurrent worktrees from triggering parallel `npm ci` disk storms:
 *  - Default / `--hook` (wired into `.githooks/post-checkout`): if `node_modules` is missing or a stale symlink,
 *    reuses a sibling worktree's real `node_modules` via symlink when `package-lock.json` SHA-256 matches. Never runs
 *    network installs or fails `git checkout`.
 *  - `--install` (`npm run worktree:deps`): tries sibling reuse first; if none matches, acquires an atomic lock in the
 *    shared `.git` common dir so at most one `npm ci` runs at a time, re-checking siblings after waiting.
 */
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const STALE_LOCK_MS = 15 * 60_000;

export function lockfileHash(dir) {
  const lockPath = join(dir, "package-lock.json");
  if (!existsSync(lockPath)) return null;
  return createHash("sha256").update(readFileSync(lockPath)).digest("hex");
}

export function listSiblingWorktrees(cwd) {
  try {
    const out = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd, encoding: "utf8" });
    return out
      .split(/\r?\n/)
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice("worktree ".length).trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function gitCommonDir(cwd) {
  try {
    const raw = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8" }).trim();
    return raw ? resolve(cwd, raw) : null;
  } catch {
    return null;
  }
}

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function isValidRealNodeModules(dir) {
  const nm = join(dir, "node_modules");
  try {
    const st = lstatSync(nm);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    return readdirSync(nm).length > 0;
  } catch {
    return false;
  }
}

export function findDonorWorktree(targetDir, candidates, targetHash) {
  if (!targetHash) return null;
  const selfReal = safeRealpath(targetDir);
  for (const cand of candidates) {
    if (!cand || safeRealpath(cand) === selfReal) continue;
    if (!isValidRealNodeModules(cand)) continue;
    if (lockfileHash(cand) === targetHash) return join(safeRealpath(cand), "node_modules");
  }
  return null;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function clearIfStaleLock(lockDir, staleMs = STALE_LOCK_MS) {
  try {
    const ownerPath = join(lockDir, "owner.json");
    if (existsSync(ownerPath)) {
      const meta = JSON.parse(readFileSync(ownerPath, "utf8"));
      if (meta?.pid && !isPidAlive(meta.pid)) {
        rmSync(lockDir, { recursive: true, force: true });
        return true;
      }
    }
    const st = statSync(lockDir);
    if (Date.now() - st.mtimeMs > staleMs) {
      rmSync(lockDir, { recursive: true, force: true });
      return true;
    }
  } catch {
    // Lock disappeared concurrently.
  }
  return false;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function withDirLock(lockDir, fn, { pollMs = 250, timeoutMs = 600_000, staleMs = STALE_LOCK_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      mkdirSync(lockDir);
      writeFileSync(join(lockDir, "owner.json"), JSON.stringify({ pid: process.pid, createdAt: Date.now() }) + "\n");
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      if (clearIfStaleLock(lockDir, staleMs)) continue;
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for worktree install lock: ${lockDir}`);
      sleepSync(pollMs);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

function defaultInstall(cwd) {
  const res = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd, stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`npm ci failed with exit code ${res.status ?? 1}`);
  }
}

export function ensureWorktreeDeps(targetDir, {
  install = false,
  candidates = null,
  lockDir = null,
  installFn = defaultInstall,
  pollMs = 250,
  timeoutMs = 600_000,
} = {}) {
  const targetHash = lockfileHash(targetDir);
  if (!targetHash) return { action: "noop", reason: "no-lockfile" };

  const nmPath = join(targetDir, "node_modules");
  let existing = null;
  try {
    existing = lstatSync(nmPath);
  } catch {
    existing = null;
  }

  if (existing) {
    if (!existing.isSymbolicLink()) {
      return { action: "noop", reason: "already-installed" };
    }
    try {
      const resolvedNm = realpathSync(nmPath);
      const donorDir = dirname(resolvedNm);
      if (statSync(resolvedNm).isDirectory() && lockfileHash(donorDir) === targetHash) {
        return { action: "noop", reason: "already-linked", target: resolvedNm };
      }
    } catch {
      // Broken symlink; fall through to unlink and re-resolve.
    }
    unlinkSync(nmPath);
  }

  const getCandidates = () => (typeof candidates === "function" ? candidates() : candidates ?? listSiblingWorktrees(targetDir));
  const donor = findDonorWorktree(targetDir, getCandidates(), targetHash);
  if (donor) {
    symlinkSync(donor, nmPath, "dir");
    return { action: "symlinked", target: donor, lockHash: targetHash };
  }

  if (!install) {
    return { action: "skipped", reason: "no-matching-donor" };
  }

  const resolvedLockDir = lockDir ?? join(gitCommonDir(targetDir) ?? targetDir, "unica-npm-ci.lock");
  return withDirLock(resolvedLockDir, () => {
    const donorAfterWait = findDonorWorktree(targetDir, getCandidates(), targetHash);
    if (donorAfterWait) {
      symlinkSync(donorAfterWait, nmPath, "dir");
      return { action: "symlinked", target: donorAfterWait, lockHash: targetHash };
    }
    installFn(targetDir);
    return { action: "installed", lockHash: targetHash };
  }, { pollMs, timeoutMs });
}

function main() {
  const args = new Set(process.argv.slice(2));
  const install = args.has("--install");
  const quiet = args.has("--hook") || args.has("--quiet");
  const cwd = process.cwd();
  const res = ensureWorktreeDeps(cwd, { install });
  if (!quiet || res.action === "symlinked" || res.action === "installed") {
    const detail = res.target ? ` -> ${res.target}` : res.reason ? ` (${res.reason})` : "";
    process.stdout.write(`[worktree-deps] ${res.action}${detail}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
