import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_AGE_MS = 10 * 60_000;

// Only a clean, committed checkout has a stable identity. Store it in this
// worktree's Git directory, separate from the shared workload limit.
function identity(root, git) {
  try {
    if (git("status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")) return null;
    const head = git("rev-parse", "HEAD");
    const base = git("rev-parse", "refs/remotes/origin/main");
    const modules = realpathSync(join(root, "node_modules"));
    const lock = statSync(join(modules, ".package-lock.json"));
    const key = JSON.stringify([head, base, process.execPath, process.version, modules, lock.ino, lock.size, lock.ctimeMs]);
    return { head, key };
  } catch {
    return null;
  }
}

// Called under the shared lock. A manual check always runs. Only the next
// pre-push hook can consume its success, for a single ref at that exact HEAD.
export async function verifiedRun({ root, stdin, run, now = Date.now, env = process.env }) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  let file, prior;
  try {
    file = join(git("rev-parse", "--absolute-git-dir"), "fast-check.json");
    try { prior = JSON.parse(readFileSync(file, "utf8")); } catch { /* Missing or invalid. */ }
    rmSync(file, { force: true });
  } catch {
    return run();
  }
  if (env.CI || env.GITHUB_ACTIONS || env.MIGRATION_BASE || env.EVENT_BEFORE || env.NODE_OPTIONS) return run();
  const before = identity(root, git);
  if (stdin !== undefined) {
    const fields = stdin.trim().split(/\s+/);
    const age = now() - prior?.time;
    if (before && fields.length === 4 && fields[1] === before.head && before.key === prior?.key
      && age >= 0 && age <= MAX_AGE_MS) return null;
    return run();
  }
  const summary = await run();
  if (summary.ok && before && before.key === identity(root, git)?.key) {
    try { writeFileSync(file, JSON.stringify({ key: before.key, time: now() }), { flag: "wx" }); }
    catch { /* The hook will run all checks. */ }
  }
  return summary;
}
