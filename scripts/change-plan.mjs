import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { classifyScope, DYNAMIC_READ_RULES, needsStagedBuild } from "../.github/scripts/pr-scope.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

export function changes() {
  const base = git("merge-base", "origin/main", "HEAD").trim();
  const tracked = git("diff", "--no-renames", "--name-only", "-z", base, "--");
  const added = git("ls-files", "-z", "--others", "--exclude-standard");
  const files = [...new Set((tracked + added).split("\0").filter(Boolean))].sort();
  return { branch: git("branch", "--show-current").trim() || "(detached)", base, files };
}

export function planFor(files) {
  const scope = classifyScope({ eventName: "pull_request", changedFiles: files });
  // Full CI already runs all unit tests. Locally --changed still misses filesystem consumers in a mixed diff.
  const consumers = DYNAMIC_READ_RULES.filter(rule => files.some(rule.match)).flatMap(rule => rule.tests);
  const extraTests = [...new Set(consumers)].sort();
  const checks = ["node scripts/guide-links.mjs"];
  if (scope.runLintAndTypes) checks.push("npm run check:fast");
  if (scope.mode === "full") checks.push("npm test");
  else if (scope.runChangedUnit) checks.push("npm run test:changed");
  if (extraTests.length) checks.push("npm test -- " + extraTests.join(" "));
  if (scope.runEngine) checks.push("npm run engine:typecheck", "npm test -- src/lib/workbook-v2/");
  if (scope.runVoiceWorker) checks.push("npm run voice:typecheck", "npm run voice:test");
  if (scope.runFamilyZones) checks.push("npm run sandbox -- bash scripts/test-family-zones.sh");
  if (scope.runReportCheckout || scope.mode === "full") checks.push("npm run sandbox -- npm run test:report-checkout");
  if (scope.runMayaBehaviour) checks.push("npm test -- src/lib/maya-gate/");
  if (scope.runAssessmentBars) checks.push("npm run assessment:bars");
  if (needsStagedBuild("pull_request", files)) checks.push("npm run check:build");
  return { scope, checks, extraTests };
}

export function runChanged({ base, files }, args, run) {
  const { scope, extraTests } = planFor(files);
  const vitest = ["node_modules/vitest/vitest.mjs", "run", "--sequence.shuffle"];
  if (scope.mode === "skip") run(["scripts/guide-links.mjs"]);
  if (scope.mode === "full" || scope.runChangedUnit) {
    run([...vitest, "--changed=" + base, ...args]);
  }
  if (extraTests.length) run([...vitest, ...extraTests]);
  if (scope.runVoiceWorker) {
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
  const { scope, checks } = planFor(diff.files);
  const count = diff.files.length;
  console.log(diff.branch, "vs", diff.base.slice(0, 9), "(" + count + (count === 1 ? " file)" : " files)"), scope.mode, scope.reason);
  if (process.argv[2] === "--run") {
    runChanged(diff, process.argv.slice(3), args => execFileSync(process.execPath, args, { stdio: "inherit" }));
  } else {
    console.log(checks.join("\n"));
  }
}
