import { testsFor } from "./changed-coverage.mjs";
import { relatedTests } from "./related-tests.mjs";
import { localBudgetDir, runCheckProcess, withLocalBudget } from "./local-budget.mjs";
import { execFileSync } from "node:child_process";
import { loadTimings, weightOf } from "../.github/scripts/unit-shards.mjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { classifyScope, DYNAMIC_READ_RULES, hostedScope, VOICE_WORKER_PATTERN } from "../.github/scripts/pr-scope.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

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

export function failedTests(dir = ".vitest-local/vitest") {
  const failed = new Set();
  try {
    for (const project of readdirSync(dir)) {
      const { results } = JSON.parse(readFileSync(join(dir, project, "results.json"), "utf8"));
      for (const [key, result] of results) {
        if (result.failed === true) failed.add(key.slice(key.indexOf(":") + 1).replaceAll("\\", "/"));
      }
    }
  } catch { }
  return failed;
}

const WORD = /[A-Za-z_][\w-]{4,}/g;
const LOCAL_TEST_BUDGET_MS = 30_000;
const FILE_OVERHEAD_MS = 500;

export function changedWords(diff) {
  const words = new Map();
  for (const line of diff.split("\n")) {
    if (/^(?:\+\+\+|---)/.test(line)) continue;
    const weight = line.startsWith("-") ? 3 : line.startsWith("+") ? 1 : 0;
    if (weight) for (const [word] of line.matchAll(WORD)) words.set(word, Math.max(words.get(word) ?? 0, weight));
  }
  return words;
}

function sharedWordScores(tests, diff, read) {
  const words = changedWords(diff);
  const uses = tests.map(file => {
    let source = "";
    try { source = words.size ? read(file, "utf8") : ""; } catch { }
    return new Set(Array.from(source.matchAll(WORD), ([word]) => word).filter(word => words.has(word)));
  });
  const seen = new Map();
  for (const set of uses) for (const word of set) seen.set(word, (seen.get(word) ?? 0) + 1);
  return new Map(tests.map((file, i) => [file, [...uses[i]].reduce((sum, word) => sum + words.get(word) / seen.get(word), 0)]));
}

export function focusedTests(files, related, hints = {}) {
  const candidates = [...new Set(related)];
  if (candidates.length <= 12) return candidates;
  const { failed = failedTests(), read = readFileSync, diff = "",
    timings = loadTimings(new URL("../.github/scripts/unit-timings.json", import.meta.url)) } = hints;
  const edited = new Set(files);
  const siblings = new Set(files.map(f => f.replace(/\.tsx?$/, ".test.ts")));
  const first = candidates.map(file => ({ file, rank: failed.has(file) ? 3 : edited.has(file) ? 2 : siblings.has(file) ? 1 : 0, ms: weightOf(file, timings) }))
    .filter(item => item.rank).sort((a, b) => b.rank - a.rank || a.ms - b.ms).slice(0, 12).map(item => item.file);
  const rest = candidates.filter(file => !first.includes(file));
  const scores = sharedWordScores(rest, diff, read);
  const ranked = rest.map(file => {
    const ms = weightOf(file, timings) + FILE_OVERHEAD_MS;
    return { file, ms, value: (scores.get(file) + 0.2) / Math.sqrt(ms) };
  }).sort((a, b) => b.value - a.value || a.file.localeCompare(b.file));
  let left = LOCAL_TEST_BUDGET_MS;
  return [...first, ...ranked.filter(({ ms }) => ms <= left && (left -= ms, true)).map(item => item.file)];
}

async function nodeCheck(args, signal) {
  const { code, output } = await runCheckProcess(process.execPath, args, { signal });
  if (code !== 0) throw Error(output || "Check failed with exit code " + code);
}

async function runAll(planned, signal) {
  try {
    for (const args of planned) await nodeCheck(args, signal);
  } catch (error) {
    if (!signal.aborted) throw error;
    process.exitCode = 1;
  }
}

export async function runChanged({ files, base }, args, run, list = relatedTests) {
  const { scope, extraTests } = planFor(files);
  const vitest = ["node_modules/vitest/vitest.mjs", "run", "--sequence.shuffle"];
  if (scope.mode === "skip") await run(["scripts/guide-links.mjs"]);
  const tooling = files.filter(f => /^(?:\.github\/)?scripts\/[^/]+\.mjs$/.test(f))
    .map(f => f.replace(/(?:\.test)?\.mjs$/, ".test.mjs")).filter(f => existsSync(f));
  if (tooling.length) await run(["--test", "--test-concurrency=2", ...new Set(tooling)]);
  if (files.some(f => f.startsWith("src/") || (f.startsWith("docs/") && f.endsWith(".json")))) {
    const related = (await list(files)).filter(f => !extraTests.includes(f));
    const diff = related.length > 12 ? git("diff", "--no-renames", "-U0", base, "--", "src", ":!*.json", ":!*.test.ts") : "";
    const selected = focusedTests(files, related, { diff });
    if (selected.length < related.length) console.log(`Running ${selected.length} of ${related.length} related files locally. GitHub runs the full suite.`);
    if (selected.length) await run([...vitest, ...selected, ...args]);
  }
  if (extraTests.length) await run([...vitest, ...extraTests]);
  if (files.some(f => VOICE_WORKER_PATTERN.test(f))) {
    await run([...vitest, "--config", "worker/maya-voice/vitest.config.mts"]);
  }
  if (scope.mode === "affected" && !scope.runPrUnit && scope.runLintAndTypes) await run(["scripts/repo-guard.mjs"]);
}

async function main() {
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
      const planned = [];
      await runChanged(diff, process.argv.slice(3), args => { planned.push(args); });
      if (planned.length) await withLocalBudget(localBudgetDir(process.cwd()), signal => runAll(planned, signal));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    console.log(checks.join("\n"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
