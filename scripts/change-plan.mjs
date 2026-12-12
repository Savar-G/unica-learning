import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { classifyScope, DYNAMIC_READ_RULES, hostedScope, VOICE_WORKER_PATTERN } from "../.github/scripts/pr-scope.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

export function changes() {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  const tracked = git("diff", "--no-renames", "--name-only", "-z", base, "--");
  const added = git("ls-files", "-z", "--others", "--exclude-standard");
  const files = [...new Set((tracked + added).split("\0").filter(Boolean))].sort();
  return { branch: git("branch", "--show-current").trim() || "(detached)", base, files };
}

export function planFor(files) {
  const input = { eventName: "pull_request", changedFiles: files };
  const scope = classifyScope(input);
  const consumers = DYNAMIC_READ_RULES.filter(rule => files.some(rule.match)).flatMap(rule => rule.tests);
  const checks = scope.mode === "skip" ? ["node scripts/guide-links.mjs"] : ["npm run check:fast", "npm run test:changed"];
  return { scope, hosted: hostedScope(input), checks, extraTests: [...new Set(consumers)].sort() };
}

// A shared dependency or config can make --changed select the entire suite.
// Keep edited tests and their siblings first, then sample the rest deterministically.
export function focusedTests(files, related) {
  const direct = new Set(files.map(f => f.replace(/(?:\.test)?\.tsx?$/, ".test.ts")));
  return [...new Set(related)].sort((a, b) => Number(direct.has(b)) - Number(direct.has(a)) || a.localeCompare(b)).slice(0, 12);
}

function listRelated(base) {
  return execFileSync(process.execPath, ["node_modules/vitest/vitest.mjs", "list", "--filesOnly", "--changed=" + base], {
    encoding: "utf8",
  }).split(/\r?\n/).map(file => relative(process.cwd(), file).replaceAll("\\", "/"))
    .filter(f => f.startsWith("src/") && f.endsWith(".test.ts"));
}

export function runChanged({ base, files }, args, run, list = listRelated) {
  const { scope, extraTests } = planFor(files);
  const vitest = ["node_modules/vitest/vitest.mjs", "run", "--sequence.shuffle"];
  if (scope.mode === "skip") run(["scripts/guide-links.mjs"]);
  const tooling = files.filter(f => /^(?:\.github\/)?scripts\/[^/]+\.mjs$/.test(f))
    .map(f => f.replace(/(?:\.test)?\.mjs$/, ".test.mjs")).filter(f => existsSync(f));
  if (tooling.length) run(["--test", "--test-concurrency=2", ...new Set(tooling)]);
  if (files.some(f => f.startsWith("src/") || (f.startsWith("docs/") && f.endsWith(".json")))) {
    const related = list(base).filter(f => !extraTests.includes(f));
    const selected = focusedTests(files, related);
    if (selected.length < related.length) console.log(`Running ${selected.length} of ${related.length} related files locally. GitHub runs the full suite.`);
    if (selected.length) run([...vitest, ...selected, ...args]);
  }
  if (extraTests.length) run([...vitest, ...extraTests]);
  if (files.some(f => VOICE_WORKER_PATTERN.test(f))) {
    run([...vitest, "--config", "worker/maya-voice/vitest.config.mts"]);
  }
  if (scope.mode === "affected" && !scope.runPrUnit && scope.runLintAndTypes) run(["scripts/repo-guard.mjs"]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let diff;
  try {
    diff = changes();
  } catch {
    console.error("Cannot compare this checkout with origin/main. Run git fetch origin main and retry from the worktree.");
    process.exit(1);
  }
  const { hosted, checks } = planFor(diff.files);
  const count = diff.files.length;
  console.log(diff.branch, "vs", diff.base.slice(0, 9), "(" + count + (count === 1 ? " file)" : " files)"), "GitHub", hosted.mode, hosted.reason);
  if (process.argv[2] === "--run") {
    runChanged(diff, process.argv.slice(3), args => execFileSync(process.execPath, args, { stdio: "inherit" }));
  } else {
    console.log(checks.join("\n"));
  }
}
