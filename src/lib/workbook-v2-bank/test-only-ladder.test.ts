// End to end (UNI-330): Levels 3 to 7 frozen for the placement test only, with no sheet, carry a whole placement test
// and its report: the ladder read, the engine's run, the report, the report card, the results email and the report
// planning, which finds no live level to plan Workbook 1 from and says nothing about it.
import { describe, expect, it, vi } from "vitest";
import { answer, DEFAULT_PLACEMENT_RULES, next, result, start, type PlacementResult, type ServedQuestion } from "@/lib/assessment-v2";
import { reportCardView } from "@/lib/assessment-v2-report/card-view";
import { buildReportPlanning, type ReportPlanningStore } from "@/lib/assessment-v2-report/planning";
import { renderResultsEmail } from "@/lib/assessment-v2-report/results-email";
import { reportTopicLabel } from "@/lib/assessment-v2-report/topic-labels";
import { v2ReportView } from "@/lib/assessment-v2-report/view";
import { freezeTestLevel } from "./freeze-level";
import { testOnlyDraft, withOwnPrompts } from "./freeze.fixtures";
import { importDraft } from "./import-draft";
import { readLadder } from "./ladder-reader";
import { memoryBankStore } from "./memory-store";
import { named } from "./store.fixtures";
import type { BankStore } from "./types";

type Rec = Record<string, unknown>;
const recs = (value: unknown) => value as Rec[];
const NAMES = ["3", "4", "5", "6", "7"];
const GRADE = 5;
const links = {
  report: "https://unicalearning.com/account/report/test?src=email",
  retake: "https://unicalearning.com/account/report/test?src=email#report-rush-title",
  call: "https://unicalearning.com/r/call?key=test",
  dashboard: "https://unicalearning.com/account?child=test",
};

/** Level `name` with no sheet and test questions of its own; topic 8 also builds on the last topic of the level below. */
function levelDraft(name: string): Rec {
  const draft = withOwnPrompts(named(testOnlyDraft(`e2e${name}`), name), `L${name}`);
  if (name !== "3") recs(draft.topics)[7].buildsOn = [`${name}-7`, `${Number(name) - 1}-20`];
  return draft;
}

async function testFrozenLadder(store: BankStore) {
  for (const name of NAMES) {
    const draft = levelDraft(name);
    const imported = await importDraft(draft, store);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(store, String((draft.level as Rec).id), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
}

/** The real engine with a child who knows Levels 3 and 4 and nothing above them. */
function placementRun(ladder: Parameters<typeof start>[0]["ladder"]) {
  let state = start({ grade: GRADE, ladder, rules: DEFAULT_PLACEMENT_RULES, seed: 7 });
  const asked: ServedQuestion[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length > 80) throw new Error("the test never finished");
    asked.push(step);
    state = answer(state, step, /^[34]-/.test(step.topicId));
  }
  return { outcome: result(state), asked };
}

describe("a placement test on levels frozen for the test only", () => {
  it("runs from the ladder read to the report, card, email and a quiet report plan", async () => {
    const store = memoryBankStore();
    await testFrozenLadder(store);
    for (const level of await store.readLevels()) expect(level.status).toBe("draft");

    const ladder = await readLadder(store);
    if (!ladder.ok) throw new Error(ladder.problems.join("\n"));
    expect(ladder.versions.map(({ levelName, version }) => [levelName, version])).toEqual(NAMES.map((name) => [name, 1]));
    expect(ladder.ladder).toHaveLength(5);
    const snapshots = await Promise.all(ladder.versions.map(({ levelId }) => store.readSnapshots(levelId)));
    expect(snapshots.flat().map(({ scope }) => scope)).toEqual(NAMES.map(() => "test"));

    const { outcome, asked } = placementRun(ladder.ladder);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every(({ question }) => ladder.answers[question.id] !== undefined)).toBe(true);
    expect(outcome.status).not.toBe("clear");
    const placed: PlacementResult = outcome;
    expect(placed.start).not.toBeNull();
    expect(ladder.versions.map(({ levelId }) => levelId)).toContain(placed.start?.levelId);

    const levels = ladder.versions.map(({ levelId, levelName }) => ({ levelId, levelName }));
    const topicTitles = Object.fromEntries(ladder.ladder.flatMap((level) => level.groups.flatMap((group) => group.topics))
      .map((topic) => [topic.id, `Invented topic ${topic.id.split("-")[1]}`]));
    if (!placed.start) throw new Error("Expected a starting topic");
    const startTitle = topicTitles[placed.start.topicId];
    expect(startTitle).toBeTruthy();

    const missing = vi.fn();
    const view = v2ReportView({
      attemptId: "test-attempt", childName: "Sam", grade: GRADE, regionLabel: "British Columbia", completedAt: "2026-12-07T18:00:00.000Z",
      answeredCount: asked.length, minutes: 20, reportOnly: false, result: placed, levels, topicTitles,
    }, missing);
    expect(missing).not.toHaveBeenCalled();
    expect(view.childName).toBe("Sam");

    // Level 2 is live, with its full freeze; none of the test-only levels is.
    const report = vi.fn();
    const planOnce = vi.fn<ReportPlanningStore["planOnce"]>(async () => ({ status: "failed" }));
    const savedPlan = vi.fn<NonNullable<ReportPlanningStore["savedPlan"]>>(async () => null);
    const planningStore: ReportPlanningStore = {
      readSavedPlan: async () => null,
      state: async () => ({ enrolment: "none", committed: null }),
      planOnce,
      savedPlan,
      liveLevels: async () => [{ levelId: "synth-live-2", levelName: "2", snapshotId: "snapshot-2", hash: "hash-2", topics: [{ code: "2-1", title: "Live topic", sheets: ["live-sheet"] }] }],
      snapshot: async () => { throw new Error("no snapshot is read"); },
      interests: async () => [],
      report,
    };
    const planning = await buildReportPlanning(planningStore, {
      attemptId: "test-attempt", parentId: "test-parent", childId: "test-child", result: placed,
      pins: ladder.versions, topicTitles, schoolGrade: GRADE, postal: null,
    });
    expect(planOnce).not.toHaveBeenCalled();
    expect(savedPlan).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
    expect(planning).toMatchObject({ enrolment: "none", plan: null, liveSnapshotMatches: false });
    expect(planning.workbook1).toMatchObject({
      code: placed.start.topicId, title: reportTopicLabel(placed.start.topicId, startTitle), levelId: placed.start.levelId,
    });

    const card = reportCardView({
      attempt: { grade: GRADE, levels, topicTitles, result: placed }, planning,
      childName: "Sam", regionLabel: "British Columbia", dateLabel: "December 7, 2026", schoolGrade: `Grade ${GRADE}`,
      dashboardHref: links.dashboard, startPlanHref: null, callHref: links.call, questions: new Map(),
    });
    if (!card) throw new Error("Missing report card.");
    expect(card.placement.level).toBe(`Level ${placed.start?.topicId.split("-")[0]}`);

    const email = renderResultsEmail({
      childName: "Sam", parentName: null, state: card.state, card, facts: { retakeAvailable: true, v2Book: false }, strength: null, links,
    });
    if (!email) throw new Error("Missing results email.");
    expect(email.subject).toBe("Sam's math results are ready");
    expect(email.text).toContain(`${card.placement.level} is the right place for Sam to start.`);
    expect(email.text).toContain(links.report);
    expect(email.text).not.toMatch(/undefined|null/);
  });
});
