import { testsFor } from "./changed-coverage.mjs";
import { localBudgetDir, runCheckProcess, withLocalBudget } from "./local-budget.mjs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { loadTimings, weightOf } from "../.github/scripts/unit-shards.mjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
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
  if (files.some(file => testsFor(file).length)) checks.push("npm run check:coverage");
  return { scope, hosted: hostedScope(input), checks, extraTests: [...new Set(consumers)].sort() };
}

// Last results are hints only. Never add a file outside Vitest's related set.
export function failedTests(dir = ".vitest-local/vitest") {
  const failed = new Set();
  try {
    for (const project of readdirSync(dir)) {
      const { results } = JSON.parse(readFileSync(join(dir, project, "results.json"), "utf8"));
      for (const [key, result] of results) {
        if (result.failed === true) failed.add(key.slice(key.indexOf(":") + 1).replaceAll("\\", "/"));
      }
    }
  } catch { /* Cold cache or a new Vitest format. */ }
  return failed;
}

const require = createRequire(import.meta.url);
const modulePath = path => path.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");

function importsChange(file, changed, read) {
  if (!changed.size) return false;
  let source;
  try { source = read(file, "utf8"); } catch { return false; }
  const { importedFiles } = require("typescript").preProcessFile(source, true, true);
  return importedFiles.some(({ fileName }) => {
    const path = fileName.startsWith("@/") ? "src/" + fileName.slice(2)
      : fileName.startsWith(".") ? posix.join(posix.dirname(file), fileName) : null;
    return path && changed.has(modulePath(path));
  });
}

// Keep discovery in Vitest. Only rank when a shared dependency exceeds the cap.
export function focusedTests(files, related, hints = {}) {
  const candidates = [...new Set(related)];
  if (candidates.length <= 12) return candidates;
  const { failed = failedTests(), read = readFileSync,
    timings = loadTimings(new URL("../.github/scripts/unit-timings.json", import.meta.url)) } = hints;
  const edited = new Set(files);
  const siblings = new Set(files.map(f => f.replace(/\.tsx?$/, ".test.ts")));
  const changed = new Set(files.filter(f => f.startsWith("src/") && !f.endsWith(".test.ts")).map(modulePath));
  const ranked = candidates.map(file => ({
    file, edited: edited.has(file), failed: failed.has(file), sibling: siblings.has(file),
    direct: importsChange(file, changed, read), ms: weightOf(file, timings),
  }));
  return ranked.sort((a, b) => Number(b.edited) - Number(a.edited) || Number(b.failed) - Number(a.failed)
    || Number(b.sibling) - Number(a.sibling) || Number(b.direct) - Number(a.direct)
    || a.ms - b.ms || a.file.localeCompare(b.file)).slice(0, 12).map(item => item.file);
}

async function nodeCheck(args, signal, capture = false) {
  const { code, output } = await runCheckProcess(process.execPath, args, { signal, capture });
  if (code !== 0) throw Error(output || "Check failed with exit code " + code);
  return output;
}

async function listRelated(base, signal) {
  const output = await nodeCheck(["node_modules/vitest/vitest.mjs", "list", "--filesOnly", "--changed=" + base], signal, "stdout");
  return output.split(/\r?\n/).map(file => relative(process.cwd(), file).replaceAll("\\", "/"))
    .filter(f => f.startsWith("src/") && f.endsWith(".test.ts"));
}

export async function runChanged({ base, files }, args, run, list = listRelated) {
  const { scope, extraTests } = planFor(files);
  const vitest = ["node_modules/vitest/vitest.mjs", "run", "--sequence.shuffle"];
  if (scope.mode === "skip") await run(["scripts/guide-links.mjs"]);
  const tooling = files.filter(f => /^(?:\.github\/)?scripts\/[^/]+\.mjs$/.test(f))
    .map(f => f.replace(/(?:\.test)?\.mjs$/, ".test.mjs")).filter(f => existsSync(f));
  if (tooling.length) await run(["--test", "--test-concurrency=2", ...new Set(tooling)]);
  if (files.some(f => f.startsWith("src/") || (f.startsWith("docs/") && f.endsWith(".json")))) {
    const related = (await list(base)).filter(f => !extraTests.includes(f));
    const selected = focusedTests(files, related);
    if (selected.length < related.length) console.log(`Running ${selected.length} of ${related.length} related files locally. GitHub runs the full suite.`);
    if (selected.length) await run([...vitest, ...selected, ...args]);
  }
  if (extraTests.length) await run([...vitest, ...extraTests]);
  if (files.some(f => VOICE_WORKER_PATTERN.test(f))) {
    await run([...vitest, "--config", "worker/maya-voice/vitest.config.mts"]);
  }
  if (scope.mode === "affected" && !scope.runPrUnit && scope.runLintAndTypes) await run(["scripts/repo-guard.mjs"]);
}

async function main(signal) {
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
    try {
      await runChanged(diff, process.argv.slice(3), args => nodeCheck(args, signal), base => listRelated(base, signal));
    } catch (error) {
      if (!signal?.aborted) console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    console.log(checks.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === "--run") await withLocalBudget(localBudgetDir(process.cwd()), main);
  else await main();
}
