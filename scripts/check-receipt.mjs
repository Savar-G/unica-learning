import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_AGE_MS = 60 * 60_000;

function filesTree(root, git) {
  const index = git("rev-parse", "--path-format=absolute", "--git-path", "index");
  const copy = `${index}.fast-check-${process.pid}`;
  const inCopy = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: "pipe", env: { ...process.env, GIT_INDEX_FILE: copy },
  }).trim();
  try {
    copyFileSync(index, copy);
    const savedSecond = Math.floor(statSync(index).mtimeMs / 1000);
    utimesSync(copy, savedSecond, savedSecond);
    inCopy("add", "--all", ":/");
    return inCopy("write-tree");
  } finally {
    rmSync(copy, { force: true });
  }
}

function identity(root, git) {
  try {
    const tree = filesTree(root, git);
    const fork = git("merge-base", "refs/remotes/origin/main", "HEAD");
    const base = git("rev-parse", "refs/remotes/origin/main");
    const modules = realpathSync(join(root, "node_modules"));
    const lock = statSync(join(modules, ".package-lock.json"));
    const key = JSON.stringify([tree, fork, base, process.execPath, process.version, modules, lock.ino, lock.size, lock.ctimeMs]);
    return { tree, key };
  } catch {
    return null;
  }
}

function treeOf(git, commit) {
  try {
    return git("rev-parse", "--verify", "--quiet", `${commit}^{tree}`);
  } catch {
    return null;
  }
}

export async function verifiedRun({ root, stdin, run, now = Date.now, env = process.env }) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  let file, prior;
  try {
    file = join(git("rev-parse", "--absolute-git-dir"), "fast-check.json");
    try { prior = JSON.parse(readFileSync(file, "utf8")); } catch { }
    rmSync(file, { force: true });
  } catch {
    return run();
  }
  if (env.CI || env.GITHUB_ACTIONS || env.MIGRATION_BASE || env.EVENT_BEFORE || env.NODE_OPTIONS) return run();
  const before = identity(root, git);
  if (stdin !== undefined) {
    const fields = stdin.trim().split(/\s+/);
    const age = now() - prior?.time;
    if (before && fields.length === 4 && treeOf(git, fields[1]) === before.tree && before.key === prior?.key
      && age >= 0 && age <= MAX_AGE_MS) return null;
    return run();
  }
  const summary = await run();
  if (summary.ok && before && before.key === identity(root, git)?.key) {
    try { writeFileSync(file, JSON.stringify({ key: before.key, time: now() }), { flag: "wx" }); }
    catch { }
  }
  return summary;
}
