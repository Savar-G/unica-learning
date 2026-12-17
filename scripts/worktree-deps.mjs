#!/usr/bin/env node
/**
 * Lockfile-hashed worktree `node_modules` reuse and serialized `npm ci` guard.
 *
 * Prevents concurrent worktrees from triggering parallel `npm ci` disk storms:
 *  - Default / `--hook` (wired into `.githooks/post-checkout`): if `node_modules` is missing or a stale symlink,
 *    reuses a sibling worktree's real `node_modules` via symlink when the recorded install and the current runtime match. Never runs
 *    network installs or fails `git checkout`.
 *  - `--install` (`npm run worktree:deps`): tries sibling reuse first; if none matches, acquires an atomic lock in the
 *    shared `.git` common dir so at most one `npm ci` runs at a time, re-checking siblings after waiting.
 */
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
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
    const raw = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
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

const STAMP = ".worktree-install.json";

function installIdentity(nm, lockHash) {
  return {
    lockHash, abi: process.versions.modules, platform: process.platform, arch: process.arch,
    installedLock: createHash("sha256").update(readFileSync(join(nm, ".package-lock.json"))).digest("hex"),
  };
}

function matchesInstall(nm, lockHash) {
  try {
    if (!lstatSync(nm).isDirectory()) return false;
    const recorded = JSON.parse(readFileSync(join(nm, STAMP), "utf8"));
    return Object.entries(installIdentity(nm, lockHash)).every(([key, value]) => recorded[key] === value);
  } catch {
    return false;
  }
}

export function findDonorWorktree(targetDir, candidates, targetHash) {
  if (!targetHash) return null;
  const selfReal = safeRealpath(targetDir);
  for (const cand of candidates) {
    if (!cand || safeRealpath(cand) === selfReal) continue;
    if (!matchesInstall(join(cand, "node_modules"), targetHash)) continue;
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
      if (meta?.pid && isPidAlive(meta.pid)) return false;
      if (meta?.pid) {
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

export function withDirLock(lockDir, fn, { pollMs = 250, timeoutMs = 600_000, staleMs = STALE_LOCK_MS, onBusy } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      mkdirSync(lockDir);
      writeFileSync(join(lockDir, "owner.json"), JSON.stringify({ pid: process.pid, createdAt: Date.now() }) + "\n");
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      if (onBusy) return onBusy();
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
  // Windows ships npm as a command script, which spawnSync cannot execute directly.
  const args = ["ci", "--no-audit", "--no-fund"];
  const options = { cwd, stdio: "inherit" };
  const res = process.platform === "win32"
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", "npm", ...args], options)
    : spawnSync("npm", args, options);
  if (res.error) throw res.error;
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
  const nmPath = join(targetDir, "node_modules");
  const siblings = () => typeof candidates === "function" ? candidates() : candidates ?? listSiblingWorktrees(targetDir);
  const check = () => {
    // Re-read both the target and donors after waiting for the shared installation lock.
    const targetHash = lockfileHash(targetDir);
    if (!targetHash) return { action: "noop", reason: "no-lockfile" };
    const existing = lstatSync(nmPath, { throwIfNoEntry: false });
    if (existing?.isDirectory()) {
      if (matchesInstall(nmPath, targetHash)) return { action: "noop", reason: "already-installed" };
      // A checkout hook never removes or overwrites a real dependency directory.
      if (!install) return { action: "skipped", reason: "unverified-install" };
      // npm ci empties a real directory before installing. Don't interrupt another checkout's tests.
      const real = realpathSync(nmPath);
      const borrowers = siblings().filter(dir => {
        const link = join(dir, "node_modules");
        return lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && safeRealpath(link) === real;
      });
      if (borrowers.length) {
        throw new Error(`node_modules is linked from other worktrees. Run npm run worktree:deps there first: ${borrowers.join(", ")}`);
      }
    } else {
      if (existing?.isSymbolicLink()) {
        const target = safeRealpath(nmPath);
        if (target === join(dirname(target), "node_modules") && lockfileHash(dirname(target)) === targetHash) {
          if (matchesInstall(target, targetHash)) return { action: "noop", reason: "already-linked", target };
          // Keep pre-upgrade links usable until the explicit refresh, but never offer one as a donor.
          if (!install && existsSync(join(target, ".package-lock.json")) && !existsSync(join(target, STAMP))) {
            return { action: "skipped", reason: "unverified-install" };
          }
        }
        unlinkSync(nmPath);
      } else if (existing) {
        throw new Error("node_modules must be a directory or symlink");
      }
      const donor = findDonorWorktree(targetDir, siblings(), targetHash);
      if (donor) {
        symlinkSync(donor, nmPath, "dir");
        return { action: "symlinked", target: donor, lockHash: targetHash };
      }
      if (!install) return { action: "skipped", reason: existing ? "detached-link" : "no-matching-donor" };
    }
    // Invalidate any old receipt before npm touches the directory, even if it later fails.
    const stamp = join(nmPath, STAMP);
    rmSync(stamp, { force: true });
    installFn(targetDir);
    if (lockfileHash(targetDir) !== targetHash) throw new Error("package-lock.json changed during npm ci");
    writeFileSync(stamp, JSON.stringify(installIdentity(nmPath, targetHash)) + "\n", { flag: "wx" });
    return { action: "installed", lockHash: targetHash };
  };
  // Donor selection and linking must be atomic with respect to the installer's borrower check.
  const shared = lockDir ?? join(gitCommonDir(targetDir) ?? targetDir, "unica-npm-ci.lock");
  return withDirLock(shared, check, {
    pollMs, timeoutMs,
    onBusy: install ? undefined : () => ({ action: "skipped", reason: "install-busy" }),
  });
}

function main() {
  const args = new Set(process.argv.slice(2));
  const install = args.has("--install");
  const quiet = args.has("--hook") || args.has("--quiet");
  const cwd = process.cwd();
  const res = ensureWorktreeDeps(cwd, { install });
  if (res.reason === "install-busy") {
    process.stderr.write("[worktree-deps] Shared lock busy. Run npm run worktree:deps before using dependencies.\n");
  }
  if (res.reason === "detached-link") {
    process.stderr.write("[worktree-deps] Removed a stale node_modules link. Run npm run worktree:deps to restore dependencies.\n");
  }
  if (res.reason === "unverified-install") {
    process.stderr.write("[worktree-deps] Unverified node_modules. Run npm run worktree:deps to refresh it.\n");
  }
  if (!quiet || res.action === "symlinked" || res.action === "installed") {
    const detail = res.target ? ` -> ${res.target}` : res.reason ? ` (${res.reason})` : "";
    process.stdout.write(`[worktree-deps] ${res.action}${detail}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
