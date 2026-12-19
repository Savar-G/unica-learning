import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { V2ReportCard } from "@/components/report-v2";
import { PlacementReportCard } from "@/components/report-v2-card";
import { memoryAssessmentV2Store } from "@/lib/assessment-v2-attempt/memory-store";
import { placementLiveGrades, placementLiveLevels } from "@/lib/assessment-v2-attempt/live-levels";
import { levelIdOf } from "@/lib/assessment-v2-attempt/attempt.fixtures";
import { startAnonymousAttempt, submitAttemptAnswer } from "@/lib/assessment-v2-attempt/service";
import { level2E2Bank } from "@/lib/workbook-v2-bank/level-2-e2.fixtures";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { readLadder } from "@/lib/workbook-v2-bank/ladder-reader";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";
import type { LiveReportLevel } from "./planning";
import { buildV2ReportFromStore } from "./server";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

type Bank = ReturnType<typeof memoryBankStore>;

async function freezeForTest(bank: Bank, level: number) {
  const draft = withOwnPrompts(named(testOnlyDraft(`saved-${level}`), String(level)), `Saved ${level}`);
  for (const topic of draft.topics as Record<string, unknown>[]) delete topic.buildsOn;
  const imported = await importDraft(draft, bank);
  if (!imported.ok) throw new Error(imported.problems.join("\n"));
  const frozen = await freezeTestLevel(bank, levelIdOf(draft), { frozenBy: "Test admin" });
  if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
}

function liveRange(levels: string, grades: string) {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", levels);
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", grades);
}

async function finishedTest(bank: Bank, saved: { lower: number; upper: number }, grade: number, gap: number, weakTopic?: string) {
  const store = memoryAssessmentV2Store();
  const deps = { store, bankStore: bank, now: () => Date.parse("2026-12-04T20:00:00Z"), newSeed: () => 7, newToken: () => "synthetic-placed" };
  const started = await startAnonymousAttempt({ grade, ...deps });
  if (!started.ok) throw new Error(started.message);
  const pinned = await readLadder(bank, saved);
  if (!pinned.ok) throw new Error(pinned.problems.join("\n"));
  let { question } = started;
  for (let count = 1; count <= 80; count++) {
    const key = pinned.answers[question.question.id];
    const [level, topic] = key.topicId.split("-").map(Number);
    const right = key.topicId !== weakTopic && (level < grade || (level === grade && topic < gap));
    const answered = await submitAttemptAnswer({
      ...deps, attemptId: started.attemptId, token: started.token, questionId: question.question.id,
      boxes: right ? key.boxes : key.boxes.map(() => "999999"), timeMs: 9_000,
    });
    if (!answered.ok) throw new Error(answered.message);
    if (answered.view.status === "completed") {
      const attempt = store.attempts.get(started.attemptId);
      if (!attempt?.result) throw new Error("Expected a completed, saved attempt");
      store.attempts.set(started.attemptId, { ...attempt, parentId: "parent-1", childId: "child-1" });
      return { store, attemptId: started.attemptId, result: attempt.result, ladder: pinned };
    }
    if (answered.view.status !== "in_progress" || !answered.view.question) throw new Error("Expected the next placement question");
    question = answered.view.question;
  }
  throw new Error("The test did not finish");
}

describe("a saved report that placed the child at a level, before and after Level 2 opens", () => {
  it.each([
    { start: "in the middle of Level 5", grade: 5, gap: 9, levels: "3-8", grades: "3-8" },
    { start: "in the middle of Level 5", grade: 5, gap: 9, levels: "3-10", grades: "3-9" },
    { start: "at the first Level 3 topic", grade: 3, gap: 1, levels: "3-8", grades: "3-8" },
    { start: "at the first Level 3 topic", grade: 3, gap: 1, levels: "3-10", grades: "3-9" },
  ])("shows a parent the same report for a start $start saved on levels $levels", async ({ grade, gap, levels, grades }) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    const bank = memoryBankStore();
    for (let level = 3; level <= 10; level++) await freezeForTest(bank, level);
    liveRange(levels, grades);
    const [lower, upper] = levels.split("-").map(Number);
    const { store, attemptId, result, ladder } = await finishedTest(bank, { lower, upper }, grade, gap);
    const topic = Number(result.start?.topicId.split("-")[1]);
    expect(result.status).not.toBe("clear");
    expect(result.start?.topicId).toMatch(new RegExp(`^${grade}-`));
    if (gap === 1) expect(topic).toBe(1);
    else expect(topic > 1 && topic < 20).toBe(true);

    const live: LiveReportLevel[] = ladder.ladder.filter(({ name }) => Number(name) <= 6).map(({ id, name, groups }) => ({
      levelId: id, levelName: name, snapshotId: `live-${name}`, hash: `hash-${name}`,
      topics: groups.flatMap(({ topics }) => topics.map((one) => ({ code: one.id, title: `Topic ${one.id}`, sheets: [`sheet-${one.id}`] }))),
    }));
    const home = live.find(({ levelId }) => levelId === result.start?.levelId)!;
    const index = home.topics.findIndex(({ code }) => code === result.start?.topicId);
    const plan = {
      snapshotHash: home.hash, region: null, scenario: null, topics: home.topics.slice(index),
      start: { code: home.topics[index].code, title: home.topics[index].title, levelId: home.levelId, levelName: home.levelName, index: index + 1, total: home.topics.length },
      books: [{ sheets: [{ sheetId: home.topics[index].sheets[0], attempt: 1 }], volume: null }],
    };
    const parentSees = async () => {
      const loaded = await buildV2ReportFromStore({
        attemptStore: store, bankStore: bank, parentId: "parent-1", attemptId, isLatestResult: async () => true, card: { src: "account" },
        childReader: async () => ({ firstName: "Leah", province: "BC", country: "CA", subdivision: null, postal: "V5K 0A1", timeZone: null }),
        planningStore: {
          state: async () => ({ enrolment: "none", committed: null }), readSavedPlan: async () => null,
          planOnce: async () => ({ status: "ready", plan }), liveLevels: async () => live,
          snapshot: async () => null, interests: async () => [], report: vi.fn(),
        },
      });
      if (loaded.status !== "found" || !loaded.report.card) throw new Error("Expected both saved report views");
      const { report } = loaded;
      return {
        report,
        main: renderToStaticMarkup(createElement(PlacementReportCard, { view: loaded.report.card })),
        backup: renderToStaticMarkup(createElement(V2ReportCard, { view: report.view })),
      };
    };

    liveRange("3-10", "3-9");
    expect([placementLiveLevels(), placementLiveGrades()]).toEqual([{ lower: 3, upper: 10 }, { lower: 3, upper: 9 }]);
    const before = await parentSees();
    await freezeForTest(bank, 2);
    liveRange("2-10", "3-9");
    expect([placementLiveLevels(), placementLiveGrades()]).toEqual([{ lower: 2, upper: 10 }, { lower: 3, upper: 9 }]);
    const after = await parentSees();

    expect(before.main).toContain(`Level ${grade}`);
    expect(before.report.purchase).toEqual({ kind: "waitlist" });
    expect(after.main).toBe(before.main);
    expect(after.backup).toBe(before.backup);
    expect(after.report).toEqual(before.report);
  }, 60_000);
});

it("shows the saved adding start and workbook waitlist after two failed checks", async () => {
  const { bankStore, freezeV2 } = await level2E2Bank();
  liveRange("2-3", "3-3");
  vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "");
  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2_SNAPSHOT", "");
  const old = await finishedTest(bankStore, { lower: 2, upper: 3 }, 3, 1, "2-10");
  const parentSees = async ({ store, attemptId }: typeof old) => {
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore, parentId: "parent-1", attemptId, isLatestResult: async () => true, card: { src: "account" },
      childReader: async () => ({ firstName: "Sample", province: "BC", country: "CA", subdivision: null, postal: null, timeZone: null }),
      planningStore: {
        state: async () => ({ enrolment: "none", committed: null }), readSavedPlan: async () => null,
        planOnce: async () => { throw new Error("Should not open a workbook plan"); }, liveLevels: async () => [],
        snapshot: async () => null, interests: async () => [], report: vi.fn(),
      },
    });
    if (loaded.status !== "found" || !loaded.report.card) throw new Error("Expected a saved report");
    return loaded.report;
  };
  const before = await parentSees(old);
  const frozen = await freezeV2();
  vi.stubEnv("ASSESSMENT_V2_LEVEL_2_E2_SNAPSHOT", `${frozen.snapshotId}:${frozen.hash}`);
  const saved = await finishedTest(bankStore, { lower: 2, upper: 3 }, 3, 1, "2-10");
  const report = await parentSees(saved);
  expect(await parentSees(old)).toEqual(before);
  expect(saved.result).toMatchObject({ start: { levelId: "level-2", topicId: "2-10" }, workingLevel: "level-2" });
  expect(saved.result.answers.filter(({ topicId }) => topicId === "2-10")).toHaveLength(4);
  expect(report.purchase).toEqual({ kind: "waitlist" });
  expect(renderToStaticMarkup(createElement(PlacementReportCard, { view: report.card! }))).toContain("Adding three-digit numbers with two carries");
});
