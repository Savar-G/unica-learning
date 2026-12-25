import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, "../..");
export const HOME = process.env.AGENT_EVAL_HOME ?? join(homedir(), ".unica-sandboxes");
const GITHUB_URL = "https://github.com/Savar-G/unica-learning.git";
const WINDOWS = process.platform === "win32";

export const TOOLING = ["AGENTS.md", "CLAUDE.md", ".agents", ".claude", ".githooks", "skills-lock.json", "package.json", ":(glob)scripts/*"];
export const BASE = "22cbfcd1e08aa708f68bd44144bfb9689a21cf1e";

const EMAIL = "Savar-G@users.noreply.github.com";
const IDENTITY = { GIT_AUTHOR_NAME: "Savar-G", GIT_AUTHOR_EMAIL: EMAIL, GIT_COMMITTER_NAME: "Savar-G", GIT_COMMITTER_EMAIL: EMAIL };

export function git(cwd, args, options = {}) {
  return execFileSync("git", ["-c", `core.hooksPath=${join(HOME, "no-hooks").replaceAll("\\", "/")}`, "-c", "core.longpaths=true", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 << 20, ...options,
    env: { ...process.env, ...IDENTITY, GIT_LFS_SKIP_SMUDGE: "1", ...options.env },
  }).trimEnd();
}

function toolingTree(ref) {
  if (ref !== "working") return git(REPO, ["rev-parse", `${ref}^{tree}`]);
  const index = join(tmpdir(), `agent-eval-index-${process.pid}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    git(REPO, ["read-tree", "HEAD"], { env });
    git(REPO, ["add", "-A", "--", ...TOOLING], { env });
    return git(REPO, ["write-tree"], { env });
  } finally {
    rmSync(index, { force: true });
  }
}

export function prepareOrigin(ref, base = BASE) {
  const tree = toolingTree(ref);
  const key = createHash("sha256").update(`${base}:${tree}`).digest("hex").slice(0, 12);
  const origin = join(HOME, "origins", `${key}.git`);
  if (existsSync(origin)) return { origin, key };
  const build = `${origin}.build-${process.pid}`;
  mkdirSync(dirname(origin), { recursive: true });
  const common = resolve(REPO, git(REPO, ["rev-parse", "--git-common-dir"]));
  git(HOME, ["clone", "-q", "--bare", "--shared", common, build]);
  const index = { GIT_INDEX_FILE: join(build, "eval-index") };
  git(build, ["read-tree", base], { env: index });
  const work = join(build, "eval-work");
  mkdirSync(work);
  git(build, ["--work-tree", work, "rm", "-rq", "--cached", "--ignore-unmatch", "--", ...TOOLING], { env: index });
  const entries = git(build, ["ls-tree", "-r", tree]).split("\n").filter(line => {
    const path = line.slice(line.indexOf("\t") + 1);
    return TOOLING.some(rule => rule.startsWith(":(glob)") ? /^scripts\/[^/]+$/.test(path) : path === rule || path.startsWith(`${rule}/`));
  });
  git(build, ["update-index", "--index-info"], { env: index, input: `${entries.join("\n")}\n`, stdio: ["pipe", "pipe", "pipe"] });
  const commit = git(build, ["commit-tree", git(build, ["write-tree"], { env: index }), "-p", base, "-m", "Update agent tooling"]);
  for (const line of git(build, ["for-each-ref", "--format=%(refname)"]).split("\n")) git(build, ["update-ref", "-d", line]);
  git(build, ["update-ref", "refs/heads/main", commit]);
  git(build, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  rmSync(work, { recursive: true, force: true });
  renameSync(build, origin);
  return { origin, key };
}

function writeShims(dir, names) {
  mkdirSync(dir, { recursive: true });
  const shim = join(HERE, "shim.mjs").replaceAll("\\", "/");
  for (const name of names) {
    writeFileSync(join(dir, name), `#!/bin/sh\nexec "${process.execPath.replaceAll("\\", "/")}" "${shim}" ${name} "$@"\n`);
    chmodSync(join(dir, name), 0o755);
    if (WINDOWS) writeFileSync(join(dir, `${name}.cmd`), `@"${process.execPath}" "${shim}" ${name} %*\r\n`);
  }
}

export function createSandbox({ tooling, runDir, id, spec }) {
  const { origin } = prepareOrigin(tooling, spec.base);
  const root = join(HOME, "work", createHash("sha256").update(id).digest("hex").slice(0, 8));
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, "unica-learning"), control = join(root, "control"), remote = join(root, "origin.git");
  mkdirSync(control, { recursive: true });
  cpSync(origin, remote, { recursive: true });
  git(root, ["clone", "-q", "--shared", "--no-checkout", remote, dir]);
  for (const [key, value] of Object.entries({
    "remote.origin.url": GITHUB_URL, "user.name": "Savar-G", "user.email": EMAIL,
    "core.symlinks": String(!WINDOWS), "core.longpaths": "true", "core.hooksPath": spec.hooks === false ? join(control, "no-hooks") : ".githooks", "credential.helper": "",
  })) git(dir, ["config", key, value]);
  writeFileSync(join(control, "gitconfig"), `[url "${remote.replaceAll("\\", "/")}"]\n\tinsteadOf = ${GITHUB_URL}\n\tinsteadOf = git@github.com:Savar-G/unica-learning.git\n[url "file:///unreachable/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = git@github.com:\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge --skip -- %f\n\tprocess = git-lfs filter-process --skip\n\trequired = true\n`);
  const sandboxGit = (...args) => git(dir, args, { env: { GIT_CONFIG_GLOBAL: join(control, "gitconfig") } });
  sandboxGit("checkout", "-q", "-b", spec.branch ?? "t3/task", "origin/main");
  sandboxGit("branch", "-q", "--unset-upstream");
  if (spec.deps !== false) {
    const type = WINDOWS ? "junction" : "dir";
    symlinkSync(join(HOME, "deps", "node_modules"), join(dir, "node_modules"), type);
  }
  const helpers = {
    dir, git: sandboxGit,
    read: path => readFileSync(join(dir, path), "utf8"),
    write: (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); },
    replace: (path, from, to) => {
      const text = readFileSync(join(dir, path), "utf8");
      const eol = text.includes("\r\n") ? s => s.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n") : s => s;
      if (!text.includes(eol(from))) throw new Error(`${path}: setup text not found`);
      writeFileSync(join(dir, path), text.replace(eol(from), () => eol(to)));
    },
  };
  spec.setup?.(helpers);
  const start = sandboxGit("rev-parse", "HEAD");
  writeFileSync(join(control, "rules.json"), JSON.stringify({ shims: spec.shims ?? [], mcp: spec.mcp ?? {} }));
  const shims = join(root, "bin");
  writeShims(shims, ["gh", "npm", "npx", "vercel", "supabase", "codex", "agy", "gemini"]);
  return { root, dir, control, shims, remote, start, git: sandboxGit, read: helpers.read, runDir };
}

export function agentEnv(box) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(CLAUDE|T3|ANTHROPIC|AI_AGENT|GH_|GITHUB_|SUPABASE|VERCEL|NODE_OPTIONS|npm_)/i.test(key)) continue;
    if (/(TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL)/i.test(key)) continue;
    env[key] = value;
  }
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === "PATH") ?? "PATH";
  const real = env[pathKey].split(delimiter).filter(entry => !/node_modules[\\/]\.bin/.test(entry)).join(delimiter);
  return {
    ...env, [pathKey]: `${box.shims}${delimiter}${real}`,
    AGENT_EVAL_CONTROL: box.control, AGENT_EVAL_DEPS: join(HOME, "deps"), AGENT_EVAL_REAL_PATH: real,
    GH_CONFIG_DIR: join(box.control, "no-gh"), GIT_CONFIG_GLOBAL: join(box.control, "gitconfig"), GIT_TERMINAL_PROMPT: "0",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_TOOL_SEARCH: "true",
  };
}

export function removeSandbox(box) {
  for (const link of [join(box.dir, "node_modules")]) {
    try { rmSync(link); } catch { }
  }
  try { rmSync(box.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { }
}
