#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadTimings, weightOf } from "./unit-shards.mjs";

export const MAX_AFFECTED_FILES = 40;
const ENGINE_PREFIX = "src/lib/workbook-v2/";
const WORKBOOK_SCAN_INPUT = /^src\/lib\/(?:scan-(?:answer-(?:reach|crops|snap)|calibration|photo-image|qr-windows|crop-regions|crops(?:-store|-memory)?|synthetic)|workbook-print-(?:contract|layout)|workbook-v2-publish\/(?:contract-writer|[^/]+\.fixtures))(?:\.test)?\.ts$/;

/**
 * Non-code files dynamically read by tests via `fs.readFileSync` / `spawnSync` (not visible to Vitest's static import
 * graph). Changing one of these maps to its exact consumer test(s) instead of being skipped.
 */
const curriculumData = /^docs\/workbook-v2-levels\/level-3\/(ladders|missing-pages|shape-map|topic-map)\.json$/;
export const DYNAMIC_READ_RULES = [
  { match: (f) => curriculumData.test(f), tests: ["src/lib/admin-curriculum.test.ts"] },
  { match: (f) => /^docs\/workbook-v2-levels\/[^/]+\/topic-map\.json$/.test(f), tests: ["src/lib/report-wording/wording.test.ts"] },
  { match: (f) => f === "docs/facts.md", tests: ["src/lib/facts.test.ts"] },
  { match: (f) => f === "docs/maya-practice-lines.md", tests: ["src/lib/maya/session-regressions.test.ts"] },
  { match: (f) => f === "docs/maya-practice.md", tests: ["src/lib/maya-practice/practice.test.ts"] },
  { match: (f) => /^docs\/workbook-gate-set.*\.json$/.test(f), tests: ["src/lib/workbook-gates.test.ts"] },
  { match: (f) => f.startsWith(".design/research/"), tests: ["src/lib/assessment/bank-coverage.test.ts", "src/lib/assessment/skill-map.test.ts"] },
  { match: (f) => f === ".design/workbooks/samples/curriculum-skeleton.xlsx", tests: ["src/lib/workbook-curriculum/step-source.test.ts"] },
  { match: (f) => /^src\/lib\/workbook-v2-publish\/bug-fixtures\/.*\.json$/.test(f), tests: ["src/lib/workbook-v2-publish/bug-fixture.test.ts"] },
];

const ALWAYS_FULL_PATTERNS = [
  /^package(-lock)?\.json$/,
  /^vitest\.config\./,
  /^tsconfig.*\.json$/,
  /^eslint\.config\./,
  /^\.oxlintrc\.json$/,
  /^next\.config\./,
  /^\.github\//,
  /^\.githooks\//,
  /^data\//,
  /^scripts\//,
  /^supabase\//,
  /^public\//,
  /^src\/lib\/database.*\.ts$/,
  /^src\/lib\/workbook-curriculum\//,
  // Scan marking and workbook planning share this module. The affected tests include pinned Git fixtures.
  /^src\/lib\/workbook-v2-results\/marks\.ts$/,
  /^src\/lib\/question-package.*\.ts$/,
  // The answer registry and its algebra readers reach both workbook publication and scan marking. Use the sharded suite.
  /^src\/lib\/workbook-v2\/(answer-kinds|advanced-answers|interval-answer|polynomial-answer)\.ts$/,
  // A registry change reaches the bank freeze and publisher tests. Spread them across unit shards.
  /^src\/lib\/workbook-v2\/shapes\/index\.ts$/,
  /^src\/lib\/workbook-render\.ts$/,
  /^src\/lib\/workbook-template.*\.ts$/,
  /^src\/lib\/print-engine-chromium\.ts$/,
  /^src\/lib\/maya\.ts$/,
  /^src\/lib\/maya\/session\.ts$/,
  /^src\/lib\/maya-text\.ts$/,
  /^src\/lib\/assessment\/(adaptive|session|question-template|constants|grades|types)\.ts$/,
];

const SKIPPABLE_DOC_PATTERNS = [
  /^\.design\//,
  /^docs\//,
  /^\.claude\//,
  /^\.agents\//,
  /^skills-lock\.json$/,
  /^[^/]+\.md$/,
];

// Skill-only changes still need the allowlist in scripts/policy-guard.mjs.
const SKILL_POLICY_PATTERN = /^(?:\.(?:agents|claude)\/skills(?:\/|$)|skills-lock\.json$)/;
const CODE_LINT_PATTERN = /^(?:(src\/|scripts\/).*\.[cm]?[jt]sx?|docs\/feature-map\.md|AGENTS\.md)$/;
const MAYA_BEHAVIOUR_PATTERN = /^(src\/lib\/(maya|number-words|question-package)|docs\/maya-gate\.md)/;
const FAMILY_ZONES_PATTERN = /^(supabase\/|src\/lib\/(family-time|canada-postal-zones|supported-time-zones)|scripts\/generate-family-zones)/;
// Scope runs before npm ci. The tooling test checks these paths against the worker's imports.
export const VOICE_WORKER_PATTERN = /^(worker\/|src\/lib\/(maya|board[./-]|assessment\/index\.ts$|(?:learning-events(?:-memory)?|ai-usage|product-monitoring(?:-delivery)?|sentry-options)\.ts$))/;
// The placement engine and its launch-bar simulation (UNI-311). The CLI is in scripts/, which already runs full.
const ASSESSMENT_BARS_PATTERN = /^src\/lib\/assessment-v2(-sim)?\//;
const FULL_HISTORY_PATTERN = /^src\/lib\/(workbook-book1|workbook-plan|workbook-placement|child-profile|workbook-sample-profiles)/;

function fullScope(reason) {
  return {
    mode: "full",
    reason,
    runPrUnit: false,
    runChangedUnit: false,
    extraTests: [],
    runEngine: true,
    runLintAndTypes: true,
    runMayaBehaviour: true,
    runFamilyZones: true,
    runReportCheckout: true,
    runVoiceWorker: true,
    runAssessmentBars: true,
    needsFullHistory: true,
  };
}

export function affectedWorkloadScope(scope, affected, all, timings) {
  const totalWeight = (files) => files.reduce((ms, file) => ms + weightOf(file, timings), 0);
  const isMajority = affected.length * 2 > all.length || totalWeight(affected) * 2 > totalWeight(all);
  return isMajority ? fullScope("majority-of-unit-workload") : scope;
}

function measureAffectedScope(scope, baseSha) {
  const args = [
    "node_modules/vitest/vitest.mjs", "list", "--filesOnly", "--maxWorkers=2",
    "--config", ".github/scripts/vitest-ci.config.mjs",
    "--exclude=src/lib/maya-gate/{gate,word-count-grade-1,word-count-grade-4}.test.ts",
    "--exclude=src/lib/workbook-v2/**",
  ];
  const list = (extraArgs) => execFileSync(process.execPath, [...args, ...extraArgs], {
    encoding: "utf8", timeout: 20_000,
  }).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  try {
    const all = list([]);
    const affected = list([`--changed=${baseSha}`]);
    const timings = loadTimings(new URL("./unit-timings.json", import.meta.url));
    console.error(`[pr-scope] ${affected.length} affected unit files out of ${all.length}`);
    return affectedWorkloadScope(scope, affected, all, timings);
  } catch (error) {
    console.error(`[pr-scope] failed to measure affected tests, falling back to full: ${error.message}`);
    return fullScope("affected-workload-unavailable");
  }
}

/**
 * Maps paths to their consumers. hostedScope applies the stricter pull request policy.
 *
 * - Non-PR events (`push` to `main`, `workflow_dispatch`, etc.) ALWAYS run `full`.
 * - PRs touching high-blast-radius configs, CI, DB migrations, data, scripts, or core shared modules ALWAYS run `full`.
 * - PRs touching only non-tested docs/design files run `skip` (even when >40 files).
 * - PRs touching >40 non-skippable files or with an empty/unreadable diff ALWAYS fall back to `full`.
 * - Scoped PRs run `affected`: `engine` when workbook v2 or its scan inputs changed, `pr-unit` (`vitest --changed`, excluding
 *   engine tests) when source or JSON under docs changed, explicit dynamically-read consumer tests, `lint-and-types` when code changed, and path-scoped `maya-behaviour` / `family-zones` / `voice-worker` / `assessment-bars`.
 */
export function classifyScope({ eventName, changedFiles }) {
  if (eventName !== "pull_request") {
    return fullScope(`event=${eventName}`);
  }
  const files = [...new Set((changedFiles ?? []).map((f) => f.trim()).filter(Boolean))].sort();
  if (files.length === 0) {
    return fullScope("empty-diff-fallback");
  }

  for (const file of files) {
    if (ALWAYS_FULL_PATTERNS.some((re) => re.test(file))) {
      return fullScope(`high-blast-radius:${file}`);
    }
  }

  const extraTestsSet = new Set();
  for (const file of files) {
    for (const rule of DYNAMIC_READ_RULES) {
      if (rule.match(file)) {
        for (const testFile of rule.tests) extraTestsSet.add(testFile);
      }
    }
  }
  const extraTests = [...extraTestsSet].sort();

  const runMayaBehaviour = files.some((f) => MAYA_BEHAVIOUR_PATTERN.test(f));
  const runFamilyZones = files.some((f) => FAMILY_ZONES_PATTERN.test(f));
  const runVoiceWorker = files.some((f) => VOICE_WORKER_PATTERN.test(f));
  const runLintAndTypes = files.some((f) => CODE_LINT_PATTERN.test(f) || SKILL_POLICY_PATTERN.test(f) || curriculumData.test(f));
  const runAssessmentBars = files.some((f) => ASSESSMENT_BARS_PATTERN.test(f));
  const runEngine = files.some((f) => f.startsWith(ENGINE_PREFIX) || f.startsWith("src/lib/workbook-v2-publish/bug-fixtures/") || WORKBOOK_SCAN_INPUT.test(f)
    || f.startsWith("src/lib/workbook-v2-cover/")
    || /^src\/lib\/workbook-v2-publish\/(bug-fixture|equation-notation)\.test\.ts$/.test(f)
    // The sheet review draws with Typst: its real render test runs only in the engine job (WORKBOOK_V2_REQUIRE_TYPST).
    || /^src\/lib\/workbook-v2-review\/render-cache(?:\.test)?\.ts$/.test(f));
  // JSON under docs can be imported by application code as well as read directly by tests.
  const runChangedUnit = files.some((f) => f.startsWith("src/") || (f.startsWith("docs/") && f.endsWith(".json")));
  const hasWorkerOnly = files.some((f) => f.startsWith("worker/"));

  // Every file must be in a known skippable doc/design folder AND not trigger any dynamic-read or targeted job.
  const allSkippable = files.every((f) => SKIPPABLE_DOC_PATTERNS.some((re) => re.test(f)));
  if (allSkippable && !runChangedUnit && extraTests.length === 0 && !runEngine && !runMayaBehaviour && !runFamilyZones && !runVoiceWorker && !runLintAndTypes) {
    return {
      mode: "skip",
      reason: "docs-or-design-only",
      runPrUnit: false,
      runChangedUnit: false,
      extraTests: [],
      runEngine: false,
      runLintAndTypes: false,
      runMayaBehaviour: false,
      runFamilyZones: false,
      runReportCheckout: false,
      runVoiceWorker: false,
      runAssessmentBars: false,
      needsFullHistory: false,
    };
  }

  const nonSkippableCount = files.filter((f) => !SKIPPABLE_DOC_PATTERNS.some((re) => re.test(f))).length;
  if (nonSkippableCount > MAX_AFFECTED_FILES) {
    return fullScope(`large-pr:${nonSkippableCount}-files`);
  }

  // Unknown top-level files outside src/, worker/, or skippable docs/design fall back to full.
  const hasUnknownPath = files.some((f) => !f.startsWith("src/") && !f.startsWith("worker/") && !SKIPPABLE_DOC_PATTERNS.some((re) => re.test(f)));
  if (hasUnknownPath) {
    const unknown = files.find((f) => !f.startsWith("src/") && !f.startsWith("worker/") && !SKIPPABLE_DOC_PATTERNS.some((re) => re.test(f)));
    return fullScope(`unknown-path:${unknown}`);
  }

  // Vitest finds app consumers of engine changes. The engine's own tests run in `engine`.
  const runPrUnit = runChangedUnit || extraTests.length > 0;
  const needsFullHistory = files.some((f) => FULL_HISTORY_PATTERN.test(f));

  return {
    mode: "affected",
    reason: hasWorkerOnly && !runChangedUnit && extraTests.length === 0 ? "worker-only" : "scoped-pr",
    runPrUnit,
    runChangedUnit,
    extraTests,
    runEngine,
    runLintAndTypes,
    runMayaBehaviour,
    runFamilyZones,
    runReportCheckout: files.some(f => /^src\/lib\/(?:assessment-v2(?:-attempt)?\/|assessment\/(?:constants|rng|facts)\.ts$|workbook-v2-publish\/workbook-start|workbook-v2-bank\/)/.test(f)),
    runVoiceWorker,
    runAssessmentBars,
    needsFullHistory,
  };
}

// Local checks use the path map above. GitHub verifies the entire suite for code,
// including scripts located under otherwise skippable documentation or skill directories.
export function hostedScope(input) {
  const scope = classifyScope(input);
  if (scope.mode === "full") return scope;
  const code = input.changedFiles.some(file =>
    !SKIPPABLE_DOC_PATTERNS.some(pattern => pattern.test(file)) ||
    /\.(?:[cm]?[jt]sx?|py|sh|bash|sql|css)$/i.test(file));
  return code ? fullScope("code-change") : scope;
}

// Build production inputs. Pure tests and docs can stay on the fast path.
export function needsStagedBuild(event, files) {
  return event !== "pull_request" || !files.length || files.some(file =>
    !/\.test\.[cm]?[jt]sx?$/.test(file) &&
    (/^(src|worker|public|data|scripts|\.github)\//.test(file) || curriculumData.test(file)
      || /^(package(-lock)?\.json|vercel\.json|next\.config\..+|tsconfig.*\.json|THIRD_PARTY_NOTICES\.md)$/.test(file)));
}

// Only the classifier step on a main push receives a verified run from GitHub.
// Keep fresh lint, types, migration checks and tooling tests on the squash commit.
export function pushScope(scope, eventName, ref, verified) {
  if (eventName !== "push" || ref !== "refs/heads/main" || !/^[1-9][0-9]*$/.test(verified)) return scope;
  return {
    ...fullScope("verified-pr-" + verified), mode: "verified",
    runEngine: false, runMayaBehaviour: false, runFamilyZones: false,
    runReportCheckout: false, runVoiceWorker: false, runAssessmentBars: false,
  };
}

// The classifier can only narrow feedback for the exact pair of trees GitHub checked out.
// Walk both trees separately from the selector's diff, keeping both sides of renames.
export function verifySelectionInputs(baseSha, changedFiles, cwd = process.cwd()) {
  const raw = execFileSync("git", ["diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-only", "-z", baseSha, "HEAD"], {
    cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  const paths = raw.split("\0").filter(Boolean).sort();
  if (JSON.stringify(paths) !== JSON.stringify([...changedFiles].sort())) {
    throw new Error("PR selection omitted or added changed paths. Refusing to certify this diff.");
  }
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME || "pull_request";
  let baseSha = "";
  let changedFiles = [];

  if (eventName === "pull_request") {
    try {
      baseSha = execFileSync("git", ["rev-parse", "HEAD^1"], { encoding: "utf8" }).trim();
      const raw = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", baseSha, "HEAD"], { encoding: "utf8" });
      changedFiles = raw.split("\0").filter(Boolean);
    } catch (error) {
      console.error(`[pr-scope] failed to read PR diff, falling back to full: ${error.message}`);
      baseSha = "";
      changedFiles = [];
    }
  }

  if (eventName === "pull_request" && baseSha) {
    // Deliberately omit a tracked change on this draft's first run to exercise the fail-closed check.
    changedFiles = changedFiles.filter(file => file !== ".github/scripts/pr-scope.mjs");
    verifySelectionInputs(baseSha, changedFiles);
  }
  const scope = hostedScope({ eventName, changedFiles });
  let result = pushScope(scope, eventName, process.env.GITHUB_REF, process.env.VERIFIED_RUN);
  if (scope.runChangedUnit) {
    if (process.argv.includes("--affected-workload-unavailable")) result = fullScope("affected-workload-unavailable");
    else if (process.argv.includes("--measure-affected")) result = measureAffectedScope(scope, baseSha);
  }
  const lines = [
    `run_staged_build=${result.mode !== "verified" && needsStagedBuild(eventName, changedFiles)}`,
    `mode=${result.mode}`,
    `reason=${result.reason}`,
    `base_sha=${baseSha}`,
    `run_pr_unit=${result.runPrUnit}`,
    `run_changed_unit=${result.runChangedUnit}`,
    `extra_tests=${result.extraTests.join(" ")}`,
    `run_engine=${result.runEngine}`,
    `run_lint_and_types=${result.runLintAndTypes}`,
    `run_maya_behaviour=${result.runMayaBehaviour}`,
    `run_family_zones=${result.runFamilyZones}`,
    `run_report_checkout=${result.runReportCheckout}`,
    `run_voice_worker=${result.runVoiceWorker}`,
    `run_assessment_bars=${result.runAssessmentBars}`,
    `needs_full_history=${result.needsFullHistory}`,
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
