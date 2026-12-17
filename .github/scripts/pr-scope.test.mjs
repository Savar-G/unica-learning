import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve } from "node:path";
import ts from "typescript";
import { needsStagedBuild, affectedWorkloadScope, classifyScope, DYNAMIC_READ_RULES, MAX_AFFECTED_FILES } from "./pr-scope.mjs";

test("affected unit work uses full CI when it represents a majority by count or runtime", () => {
  const scope = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/workbook-v2/contract.ts"] });
  const all = ["a", "b", "c", "d"];
  const timings = { a: 7, b: 1, c: 1, d: 1 };
  assert.equal(scope.mode, "affected");
  assert.equal(affectedWorkloadScope(scope, ["b", "c"], all, timings), scope);
  for (const affected of [["a"], ["b", "c", "d"]]) {
    const full = affectedWorkloadScope(scope, affected, all, timings);
    assert.equal(full.mode, "full");
    assert.equal(full.runPrUnit, false);
    assert.equal(full.runEngine, true);
  }
});

test("workbook shape registration uses sharded CI while an isolated shape stays scoped", () => {
  const registry = "src/lib/workbook-v2/shapes/index.ts";
  const shape = "src/lib/workbook-v2/shapes/fraction-rewrite.ts";
  const shared = classifyScope({ eventName: "pull_request", changedFiles: [registry, shape] });
  assert.equal(shared.mode, "full");
  assert.equal(shared.reason, `high-blast-radius:${registry}`);
  assert.equal(shared.runEngine, true);
  assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [shape] }).mode, "affected");
});

test("push to main and workflow_dispatch always run full suite including engine", () => {
  for (const eventName of ["push", "workflow_dispatch"]) {
    const scope = classifyScope({ eventName, changedFiles: ["docs/ci/README.md"] });
    assert.equal(scope.mode, "full");
    assert.equal(scope.runEngine, true);
    assert.equal(scope.runLintAndTypes, true);
    assert.equal(scope.runMayaBehaviour, true);
    assert.equal(scope.runFamilyZones, true);
    assert.equal(scope.runVoiceWorker, true);
  }
});

test("docs-only and design-only PRs skip when no dynamic-read file is touched", () => {
  const scope = classifyScope({
    eventName: "pull_request",
    changedFiles: [
      "docs/ci/README.md",
      "docs/workbook-v2.md",
      "docs/workbook-v2-engine.md",
      ".design/mockups/dashboard.html",
      "DESIGN.md",
    ],
  });
  assert.equal(scope.mode, "skip");
  assert.equal(scope.runEngine, false);
  assert.equal(scope.runPrUnit, false);
  assert.equal(scope.runLintAndTypes, false);
  assert.equal(scope.runMayaBehaviour, false);
  assert.equal(scope.runFamilyZones, false);
  assert.equal(scope.runVoiceWorker, false);
});

test("dynamically-read docs trigger their exact consumer tests instead of skipping", () => {
  const facts = classifyScope({ eventName: "pull_request", changedFiles: ["docs/facts.md"] });
  assert.equal(facts.mode, "affected");
  assert.equal(facts.runPrUnit, true);
  assert.equal(facts.runChangedUnit, false);
  assert.deepEqual(facts.extraTests, ["src/lib/facts.test.ts"]);
  assert.equal(facts.runLintAndTypes, false);

  const gate = classifyScope({ eventName: "pull_request", changedFiles: ["docs/maya-gate.md"] });
  assert.equal(gate.mode, "affected");
  assert.equal(gate.runMayaBehaviour, true);
  assert.equal(gate.runPrUnit, false);

  const agents = classifyScope({ eventName: "pull_request", changedFiles: ["AGENTS.md"] });
  assert.equal(agents.mode, "affected");
  assert.deepEqual(agents.extraTests, []);
  assert.equal(agents.runLintAndTypes, true);

  const practiceDoc = classifyScope({ eventName: "pull_request", changedFiles: ["docs/maya-practice.md"] });
  assert.equal(practiceDoc.mode, "affected");
  assert.deepEqual(practiceDoc.extraTests, ["src/lib/maya-practice/practice.test.ts"]);

  const featureMap = classifyScope({ eventName: "pull_request", changedFiles: ["docs/feature-map.md"] });
  assert.equal(featureMap.mode, "affected");
  assert.equal(featureMap.runLintAndTypes, true);
  assert.equal(featureMap.runPrUnit, false);

  const research = classifyScope({ eventName: "pull_request", changedFiles: [".design/research/foo.csv"] });
  assert.equal(research.mode, "affected");
  assert.deepEqual(research.extraTests, ["src/lib/assessment/bank-coverage.test.ts", "src/lib/assessment/skill-map.test.ts"]);

  const bugFixture = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/workbook-v2-publish/bug-fixtures/missing-level.json"] });
  assert.equal(bugFixture.mode, "affected");
  assert.equal(bugFixture.runPrUnit, true);
  assert.deepEqual(bugFixture.extraTests, ["src/lib/workbook-v2-publish/bug-fixture.test.ts"]);
  assert.equal(bugFixture.runEngine, true);
});

test("scoped feature PR runs affected unit + lint-and-types without engine or unrelated suites", () => {
  const scope = classifyScope({
    eventName: "pull_request",
    changedFiles: ["src/components/referral-card.tsx", "src/components/referral-card.test.ts"],
  });
  assert.equal(scope.mode, "affected");
  assert.equal(scope.runEngine, false);
  assert.equal(scope.runPrUnit, true);
  assert.equal(scope.runChangedUnit, true);
  assert.equal(scope.runLintAndTypes, true);
  assert.equal(scope.runMayaBehaviour, false);
  assert.equal(scope.runFamilyZones, false);
  assert.equal(scope.runVoiceWorker, false);
  assert.equal(scope.needsFullHistory, false);
});

test("worker-only PR runs voice-worker without engine, unit, or lint-and-types", () => {
  const scope = classifyScope({
    eventName: "pull_request",
    changedFiles: ["worker/maya-voice/src/call.ts", "worker/maya-voice/src/call.test.ts"],
  });
  assert.equal(scope.mode, "affected");
  assert.equal(scope.runEngine, false);
  assert.equal(scope.runPrUnit, false);
  assert.equal(scope.runLintAndTypes, false);
  assert.equal(scope.runVoiceWorker, true);
  assert.equal(scope.runMayaBehaviour, false);
});

test("placement engine and simulation PRs run the assessment launch bars; full runs always do; others do not", () => {
  for (const file of ["src/lib/assessment-v2/steps.ts", "src/lib/assessment-v2-sim/child.ts"]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles: [file] });
    assert.equal(scope.mode, "affected");
    assert.equal(scope.runAssessmentBars, true, file);
  }
  for (const file of ["src/lib/assessment/report.ts", "src/lib/assessment-v2.md", "src/lib/maya/claim.ts", "docs/ci/README.md"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runAssessmentBars, false, file);
  }
  assert.equal(classifyScope({ eventName: "pull_request", changedFiles: ["scripts/assessment-bars.ts"] }).runAssessmentBars, true);
  assert.equal(classifyScope({ eventName: "push", changedFiles: ["docs/ci/README.md"] }).runAssessmentBars, true);
});

test("a new export of the real ladder (UNI-331) or a change to its exporter runs the assessment launch bars", () => {
  const ladder = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/assessment-v2-sim/real-ladder.json"] });
  assert.equal(ladder.mode, "affected");
  assert.equal(ladder.runAssessmentBars, true);
  assert.equal(ladder.runChangedUnit, true);
  for (const file of ["src/lib/assessment-v2-sim/real-ladder.ts", "src/lib/assessment-v2-sim/export-ladder.ts", "scripts/assessment-bars-export-ladder.ts", "scripts/assessment-bars-export-ladder.mjs", "scripts/assessment-bars.mjs"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runAssessmentBars, true, file);
  }
});

test("scoped Maya and family-time PRs enable their targeted suites", () => {
  const maya = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/maya/claim.ts"] });
  assert.equal(maya.mode, "affected");
  assert.equal(maya.runMayaBehaviour, true);
  assert.equal(maya.runVoiceWorker, true);
  assert.equal(maya.runFamilyZones, false);

  const tz = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/family-time.ts"] });
  assert.equal(tz.mode, "affected");
  assert.equal(tz.runFamilyZones, true);
  assert.equal(tz.runMayaBehaviour, false);

  const plan = classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/workbook-plan.ts"] });
  assert.equal(plan.mode, "affected");
  assert.equal(plan.needsFullHistory, true);
});

test("high-blast-radius, unknown, empty, and large PRs fall back to full suite including engine", () => {
  for (const file of [
    "package.json",
    "package-lock.json",
    "vitest.config.mts",
    "tsconfig.json",
    "tsconfig.engine.json",
    "eslint.config.mjs",
    ".oxlintrc.json",
    ".github/workflows/ci.yml",
    ".githooks/pre-push",
    "data/curriculum/step-progressions-k9.json",
    "scripts/ci-audit.mjs",
    "scripts/workbook-v2.ts",
    "supabase/migrations/20261120_test.sql",
    "public/robots.txt",
    "src/lib/database.ts",
    "src/lib/maya/session.ts",
    "src/lib/workbook-v2/answer-kinds.ts",
    "src/lib/workbook-v2/advanced-answers.ts",
    "src/lib/workbook-v2/interval-answer.ts",
    "src/lib/workbook-v2/polynomial-answer.ts",
    "src/lib/print-engine-chromium.ts",
    "src/lib/assessment/adaptive.ts",
    "src/lib/assessment/question-template.ts",
    "src/lib/assessment/constants.ts",
    "src/lib/assessment/grades.ts",
    "unknown-root-config.toml",
  ]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles: [file] });
    assert.equal(scope.mode, "full", `expected ${file} to trigger full mode`);
    assert.equal(scope.runEngine, true, `expected ${file} to run engine in full mode`);
  }

  const empty = classifyScope({ eventName: "pull_request", changedFiles: [] });
  assert.equal(empty.mode, "full");
  assert.equal(empty.runEngine, true);

  const many = Array.from({ length: MAX_AFFECTED_FILES + 1 }, (_, i) => `src/components/c${i}.tsx`);
  const large = classifyScope({ eventName: "pull_request", changedFiles: many });
  assert.equal(large.mode, "full");
  assert.equal(large.runEngine, true);
});

test("shared workbook marks run full CI while isolated struggle report changes stay scoped", () => {
  const marks = "src/lib/workbook-v2-results/marks.ts";
  const report = ["struggle.ts", "struggle-history.ts", "struggle-server.ts", "server.test.ts"]
    .map((file) => `src/lib/workbook-v2-results/${file}`);

  const shared = classifyScope({ eventName: "pull_request", changedFiles: [marks, ...report] });
  assert.equal(shared.mode, "full");
  assert.equal(shared.reason, `high-blast-radius:${marks}`);
  assert.equal(shared.runPrUnit, false);
  assert.equal(shared.runEngine, true);
  assert.equal(shared.needsFullHistory, true);

  const isolated = classifyScope({ eventName: "pull_request", changedFiles: report });
  assert.equal(isolated.mode, "affected");
  assert.equal(isolated.runChangedUnit, true);
  assert.equal(isolated.runEngine, false);
  assert.equal(isolated.needsFullHistory, false);
});

test("individual and bulk skill edits always run the repo allowlist", () => {
  const bulk = Array.from({ length: MAX_AFFECTED_FILES + 20 }, (_, i) => `.agents/skills/s${i}/SKILL.md`);
  for (const changedFiles of [[".agents/skills/tdd/SKILL.md"], [".claude/skills/tdd"], ["skills-lock.json"], bulk]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles });
    assert.equal(scope.mode, "affected");
    assert.equal(scope.runLintAndTypes, true);
    assert.equal(scope.runEngine, false);
    assert.equal(scope.runPrUnit, false);
  }
});

test("an engine-only PR runs the engine job and no full suite, Maya, zones or voice job", () => {
  for (const changedFiles of [
    ["src/lib/workbook-v2/build/build-book.ts"],
    ["src/lib/workbook-v2/build/build-book.ts", "docs/workbook-v2-engine.md"],
    ["src/lib/workbook-v2/render/page.typ"],
    ["src/lib/workbook-v2/render/fonts/Geist-Regular.ttf"],
    ["src/lib/workbook-v2/fixtures/snapshot.json", "docs/workbook-v2.md"],
  ]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles });
    assert.equal(scope.mode, "affected", JSON.stringify(changedFiles));
    assert.equal(scope.runEngine, true, JSON.stringify(changedFiles));
    assert.equal(scope.runChangedUnit, true, JSON.stringify(changedFiles));
    assert.deepEqual(scope.extraTests, [], JSON.stringify(changedFiles));
    assert.equal(scope.runMayaBehaviour, false, JSON.stringify(changedFiles));
    assert.equal(scope.runFamilyZones, false, JSON.stringify(changedFiles));
    assert.equal(scope.runVoiceWorker, false, JSON.stringify(changedFiles));
    assert.equal(scope.needsFullHistory, false, JSON.stringify(changedFiles));
  }

  // Engine docs alone stay skip.
  const docsOnly = classifyScope({
    eventName: "pull_request",
    changedFiles: ["docs/workbook-v2-engine.md", "docs/workbook-v2.md"],
  });
  assert.equal(docsOnly.mode, "skip");
  assert.equal(docsOnly.runEngine, false);
  assert.equal(docsOnly.runPrUnit, false);
  assert.equal(docsOnly.runLintAndTypes, false);

  // Lint-and-types still runs when an engine TS file changes.
  const tsChange = classifyScope({
    eventName: "pull_request",
    changedFiles: ["src/lib/workbook-v2/build/build-book.ts"],
  });
  assert.equal(tsChange.runLintAndTypes, true);
});

test("an app PR with engine files runs both affected unit tests and engine job", () => {
  const mixed = classifyScope({
    eventName: "pull_request",
    changedFiles: ["src/components/referral-card.tsx", "src/lib/workbook-v2/build/build-book.ts"],
  });
  assert.equal(mixed.mode, "affected");
  assert.equal(mixed.runEngine, true);
  assert.equal(mixed.runPrUnit, true);
  assert.equal(mixed.runChangedUnit, true);
  assert.equal(mixed.runLintAndTypes, true);
  assert.equal(mixed.runMayaBehaviour, false);
  assert.equal(mixed.runFamilyZones, false);
  assert.equal(mixed.runVoiceWorker, false);

  // App file plus engine doc only does not need the engine job.
  const appPlusEngineDoc = classifyScope({
    eventName: "pull_request",
    changedFiles: ["src/components/referral-card.tsx", "docs/workbook-v2-engine.md"],
  });
  assert.equal(appPlusEngineDoc.mode, "affected");
  assert.equal(appPlusEngineDoc.runEngine, false);
  assert.equal(appPlusEngineDoc.runPrUnit, true);
});

test("a scanner or publish contract change runs the workbook scan conformance job", () => {
  const answerGeometry = ["reach", "crops", "snap"].flatMap(name => [
    `src/lib/scan-answer-${name}.ts`, `src/lib/scan-answer-${name}.test.ts`,
  ]);
  const fixtures = ["publish", "scan", "scan-geometry", "conformance-book"].map(name =>
    "src/lib/workbook-v2-publish/" + name + ".fixtures.ts");
  for (const file of ["src/lib/scan-photo-image.ts", "src/lib/scan-calibration.ts", "src/lib/scan-synthetic.ts",
    "src/lib/scan-crops-memory.ts", "src/lib/workbook-v2-publish/contract-writer.test.ts", ...fixtures, ...answerGeometry]) {
    const scope = classifyScope({ eventName: "pull_request", changedFiles: [file] });
    assert.equal(scope.runEngine, true, file);
  }
});

test("a sheet review render change runs the engine job, which has Typst", () => {
  for (const file of ["src/lib/workbook-v2-review/render-cache.ts", "src/lib/workbook-v2-review/render-cache.test.ts"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runEngine, true, file);
  }
  assert.equal(classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/workbook-v2-review/view.ts"] }).runEngine, false);
});

test("workbook-v2 has no DYNAMIC_READ_RULES entry now that engine owns its tests", () => {
  const hits = DYNAMIC_READ_RULES.filter((rule) =>
    rule.match("src/lib/workbook-v2/render/page.typ") || rule.match("src/lib/workbook-v2/build/build-book.ts"));
  assert.deepEqual(hits, []);
});

test("curriculum data runs its consuming tests and checks the bundled JSON imports", () => {
  for (const name of ["ladders", "missing-pages", "shape-map", "topic-map"]) {
    const path = `docs/workbook-v2-levels/level-3/${name}.json`;
    const scope = classifyScope({ eventName: "pull_request", changedFiles: [path] });
    assert.ok(scope.runLintAndTypes && scope.runPrUnit && scope.runChangedUnit, path);
    assert.ok(scope.extraTests.includes("src/lib/admin-curriculum.test.ts"), path);
  }
  for (const file of ["docs/workbook-v2-levels/level-3/approvals.json", "docs/workbook-gate-set.json"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runChangedUnit, true, file);
  }
  const mixed = classifyScope({ eventName: "pull_request", changedFiles: ["docs/workbook-v2-levels/level-9/topic-map.json", "src/components/contact-form.tsx"] });
  assert.ok(mixed.extraTests.includes("src/lib/report-wording/wording.test.ts"));
});

test("Typst suites outside the engine and cover inputs select the renderer job", () => {
  for (const file of ["cover/cover-model.ts", "cover/cover-plan.test.ts", "publish/equation-notation.test.ts", "publish/bug-fixture.test.ts"]) {
    assert.ok(classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/workbook-v2-" + file] }).runEngine, file);
  }
});

test("shared voice dependencies select the worker even without a worker edit", () => {
  for (const name of ["board/index", "board-protocol", "board-rpc", "board-speech", "ai-usage", "product-monitoring", "product-monitoring-delivery", "sentry-options"]) {
    assert.ok(classifyScope({ eventName: "pull_request", changedFiles: ["src/lib/" + name + ".ts"] }).runVoiceWorker, name);
  }
});

test("each shared module imported directly by the voice project selects the worker", () => {
  const dir = "worker/maya-voice";
  const config = ts.readConfigFile(dir + "/tsconfig.json", ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(dir));
  const shared = new Set();
  for (const file of readdirSync(dir + "/src", { recursive: true }).filter(f => f.endsWith(".ts"))) {
    const source = resolve(dir, "src", file);
    for (const { fileName } of ts.preProcessFile(readFileSync(source, "utf8")).importedFiles) {
      if (!fileName.startsWith("@/") && !fileName.startsWith(".")) continue;
      const target = ts.resolveModuleName(fileName, source, options, ts.sys).resolvedModule;
      assert.ok(target, fileName);
      const path = relative(process.cwd(), target.resolvedFileName).replaceAll("\\", "/");
      if (path.startsWith("src/")) shared.add(path);
    }
  }
  assert.ok(shared.has("src/lib/board/index.ts"));
  for (const file of shared) assert.ok(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runVoiceWorker, file);
});

test("production inputs stage a build, including locks, runtime modules, fonts and voice packaging", () => {
  for (const file of ["src/lib/new-runtime.ts", "src/app/page.tsx", "src/ds/fonts/Geist.woff2", "public/photo.jpg",
    "worker/maya-voice/Dockerfile", "vercel.json", "scripts/stage-typst.ts", "package-lock.json", "next.config.ts",
    "docs/workbook-v2-levels/level-3/topic-map.json"]) assert.equal(needsStagedBuild("pull_request", [file]), true, file);
  assert.equal(needsStagedBuild("pull_request", ["docs/facts.md", "src/lib/name.test.ts"]), false);
  assert.equal(needsStagedBuild("pull_request", []), true);
  assert.equal(needsStagedBuild("push", []), true);
});

test("attempt and workbook start changes require the disposable SQL checks", () => {
  for (const file of ["src/lib/assessment-v2-attempt/memory-store.ts", "src/lib/assessment-v2-attempt/claim-store.ts",
    "src/lib/workbook-v2-publish/workbook-start-memory.ts", "src/lib/workbook-v2-bank/freeze-level.ts",
    "supabase/migrations/new.sql", "supabase/tests/attempt_transitions.cjs"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runReportCheckout, true, file);
  }
  for (const file of ["docs/notes.md", "src/components/title.tsx"]) {
    assert.equal(classifyScope({ eventName: "pull_request", changedFiles: [file] }).runReportCheckout, false, file);
  }
});

test("every runtime dependency of the SQL comparison stores selects report checkout", async () => {
  const { build } = await import("esbuild");
  const { metafile } = await build({
    entryPoints: ["memory-store", "claim-store"].map(name => "src/lib/assessment-v2-attempt/" + name + ".ts"),
    outdir: "out", write: false, bundle: true, platform: "node", format: "esm", metafile: true,
  });
  const inputs = Object.keys(metafile.inputs).filter(file => file.startsWith("src/"));
  assert.ok(inputs.length >= 2);
  const missed = inputs.filter(file => !classifyScope({ eventName: "pull_request", changedFiles: [file] }).runReportCheckout);
  assert.deepEqual(missed, []);
});

test("hosted code changes require full CI even when local selection is small", async () => {
  const { hostedScope } = await import("./pr-scope.mjs");
  const hosted = (...changedFiles) => hostedScope({ eventName: "pull_request", changedFiles });
  for (const file of ["src/app/page.tsx", "src/lib/x.test.ts", "worker/maya-voice/src/agent.ts", "src/app/site.css", "docs/example.ts", ".agents/skills/demo/check.py"]) {
    const scope = hosted("README.md", file);
    assert.equal(scope.mode, "full", file);
    assert.equal(scope.runPrUnit, false);
    assert.ok(scope.runEngine && scope.runVoiceWorker && scope.runLintAndTypes && scope.runReportCheckout);
  }
  assert.equal(hosted("README.md").mode, "skip");
  assert.equal(hosted("docs/facts.md").mode, "affected");
  assert.ok(hosted("docs/facts.md").extraTests.includes("src/lib/facts.test.ts"));
  assert.equal(hostedScope({ eventName: "push", changedFiles: ["README.md"] }).mode, "full");
});

test("selection cannot hide a real change among docs, including either side of a rename", async (t) => {
  const { verifySelectionInputs } = await import("./pr-scope.mjs");
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync, writeFileSync, renameSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const cwd = mkdtempSync(resolve(tmpdir(), "ci-inputs-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.org",
    "-c", "commit.gpgSign=false", "-c", "core.hooksPath=disabled", ...args], { cwd });
  git("init", "-q");
  writeFileSync(resolve(cwd, "calculation.ts"), "export const total = 4;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  renameSync(resolve(cwd, "calculation.ts"), resolve(cwd, "two words.ts"));
  writeFileSync(resolve(cwd, "README.md"), "Example");
  git("add", "-A");
  git("commit", "-qm", "rename and document");
  const paths = ["two words.ts", "README.md", "calculation.ts"];
  verifySelectionInputs("HEAD^1", paths, cwd);
  for (const omit of paths) {
    assert.throws(() => verifySelectionInputs("HEAD^1", paths.filter(file => file !== omit), cwd), /omitted/);
  }
  assert.throws(() => verifySelectionInputs("HEAD^1", [...paths, paths[0]], cwd), /added/);
});
