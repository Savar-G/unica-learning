import { describe, expect, it, vi } from "vitest";
import { dayLengths } from "@/lib/workbook-v2/assemble/plan-book";
import { validateSnapshot } from "@/lib/workbook-v2/bank/snapshot";
import { buildBook, planBook, wholeBook } from "@/lib/workbook-v2/build/build-book";
import { factsSnapshotFile, inventedSnapshotFile } from "@/lib/workbook-v2/testing/sample";
import { fakeRenderer } from "@/lib/workbook-v2/testing/fake-renderer";
import { V2_QR_TOKEN } from "@/lib/workbook-v2-publish/input";
import { goalMonthsOf, projectionMonths, reportPath } from "./path";
import { buildReportPlanning, type ReportPlanningInput, type ReportPlanningStore } from "./planning";
import { planWorkbook1, previewBookId, previewQrText, type ReportStart, type Workbook1Plan } from "./workbook-plan";

const CHILD = "30000000-0000-4000-8000-000000000001";
const TOPICS = Array.from({ length: 20 }, (_, i) => i + 1);
const topicRef = (level: string, topic: number) => ({ levelId: `level-${level}`, topicId: `${level}-${topic}` });
const topicsOf = (level: string) => TOPICS.map((n) => ({
  id: `topic-${n}`, code: `${level}-${n}`, title: `Topic ${n}`,
  sheets: Array.from({ length: 10 }, (_, i) => `topic-${n}-sheet-${i + 1}`),
}));
const live = (levelName: string) => ({
  levelName, levelId: `level-${levelName}`, snapshotId: `snapshot-${levelName}`, hash: `hash-${levelName}`, topics: topicsOf(levelName),
});
const level2 = live("2");
const rawFacts = factsSnapshotFile();
const raw = {
  ...rawFacts, topics: level2.topics,
  sheets: level2.topics.flatMap((topic) => topic.sheets).map((id, i) => ({ ...rawFacts.sheets[0], id, firstPage: 2 * i + 1 })),
};

const levels = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "Calc 1", "Calc 2"];
const input: ReportPlanningInput = {
  attemptId: "test-attempt", parentId: "test-parent", childId: CHILD, postal: "V6B 2W9", schoolGrade: 3,
  result: { status: "placed", workingLevel: "level-2", start: topicRef("2", 20) },
  pins: levels.map((levelName) => ({ levelName, levelId: `level-${levelName}` })),
  topicTitles: { "2-20": "Pinned last topic" },
};

function store(saved: Workbook1Plan | null = null) {
  let plan = saved;
  const deps = {
    state: vi.fn<ReportPlanningStore["state"]>(async () => ({ enrolment: "none", committed: null })),
    planOnce: vi.fn<ReportPlanningStore["planOnce"]>(async (_input, build, current) => {
      if (plan && (current?.(plan) ?? true)) return { status: "ready", plan };
      const built = await build();
      if (!built) return { status: "failed" };
      plan = built;
      return { status: "ready", plan };
    }),
    savedPlan: vi.fn<NonNullable<ReportPlanningStore["savedPlan"]>>(async (_input, current) =>
      plan && (current?.(plan) ?? true) ? plan : null),
    liveLevels: vi.fn(async () => levels.map(live)),
    snapshot: vi.fn<ReportPlanningStore["snapshot"]>(async () => raw),
    interests: vi.fn(async () => []),
    report: vi.fn(),
    readSavedPlan: vi.fn(async () => null),
  } satisfies ReportPlanningStore;
  return deps;
}

describe("Workbook 1 plan for a finished report", () => {
  it("plans 4, 5 and 1 sheets on Level 2's last topic and passes the whole-book checks", async () => {
    const read = validateSnapshot(raw);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const plan = planWorkbook1({ childId: CHILD, ...read, snapshotHash: read.hash, start: topicRef("2", 20), postal: null, interests: [] });
    if (!plan) throw new Error("Expected a plan");
    expect(plan.start).toMatchObject({ code: "2-20", index: 20, total: 20 });
    expect(plan.topics.map(({ code }) => code)).toEqual(["2-20"]);
    expect(plan.books).toHaveLength(1);
    const sheets = plan.books[0].sheets.map((sheet, i) => ({
      ...sheet, qr: { front: previewQrText(2 * i), back: previewQrText(2 * i + 1) },
    }));
    expect(dayLengths(sheets.map(({ startsDay }) => startsDay === true))).toEqual([4, 5, 1]);
    const qrTexts = sheets.flatMap(({ qr }) => [qr.front, qr.back]);
    expect(new Set(qrTexts).size).toBe(20);
    expect(qrTexts.some((qr) => V2_QR_TOKEN.test(qr))).toBe(false);
    const built = await buildBook({ snapshot: raw, book: { childId: CHILD, bookId: previewBookId(1), sheets } }, fakeRenderer(), wholeBook(9));
    if (built.status !== "built") throw new Error(built.problems.join("\n"));
    expect(built.pages).toHaveLength(20);
    const publisher = planBook({
      snapshot: raw, book: { childId: CHILD, bookId: "issued-book", sheets: sheets.map((sheet, i) => ({
        ...sheet, qr: { front: `issued-page/${2 * i}`, back: `issued-page/${2 * i + 1}` },
      })) },
    });
    if (!publisher.ok) throw new Error(publisher.problems.join("\n"));
    expect(built.items.map(({ question }) => question)).toEqual(publisher.items.map(({ question }) => question));
  });

  it.each([["V6B 2W9", "CA"], ["H2X 1Y4", "CA"], ["02108", "US"]])(
    "stores the publisher's region and first supported interest for %s", (postal, region) => {
      const rawStory = inventedSnapshotFile();
      const last = rawStory.sheets.at(-1);
      if (!last) throw new Error("Expected a story sheet");
      const extra = { ...last, id: "story-problems-2", firstPage: last.firstPage + 2 };
      const read = validateSnapshot({
        ...rawStory, sheets: [...rawStory.sheets, extra],
        topics: rawStory.topics.map((topic) => ({ ...topic, sheets: [...topic.sheets, extra.id] })),
      });
      if (!read.ok) throw new Error(read.problems.join("\n"));
      expect(planWorkbook1({
        childId: CHILD, snapshot: read.snapshot, snapshotHash: read.hash, start: topicRef("3", 20),
        postal, interests: ["unsupported", "space"],
      })).toMatchObject({ region, scenario: "space" });
    },
  );

  it("uses the committed sheet, keeps the saved plan after a freeze, and logs a changed start", async () => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-2", sheetId: "topic-19-sheet-1", fromAttempt: false } });
    const first = await buildReportPlanning(deps, input);
    expect(first.plan?.books[0].sheets[0].sheetId).toBe("topic-19-sheet-1");
    expect(first.workbook1).toMatchObject({ code: "2-19", index: 19, total: 20, stillStarts: true });
    expect(first.liveSnapshotMatches).toBe(true);
    expect(deps.report).not.toHaveBeenCalled();

    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-2", sheetId: "topic-20-sheet-1", fromAttempt: true } });
    deps.liveLevels.mockResolvedValue([{ ...level2, hash: "new-hash" }]);
    const second = await buildReportPlanning(deps, input);
    expect(second.plan).toBe(first.plan);
    expect(deps.snapshot).toHaveBeenCalledTimes(1);
    expect(second.liveSnapshotMatches).toBe(false);
    expect(second.workbook1).toMatchObject({ code: "2-19", stillStarts: false });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_start_mismatch");
  });

  it.each([true, false])("reads the goal from the level this test starts the child in, not from the measured one (this attempt's saved start: %s)", async (fromAttempt) => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-2", sheetId: "topic-19-sheet-1", fromAttempt } });
    const report = await buildReportPlanning(deps, { ...input, schoolGrade: 3, result: { ...input.result, workingLevel: "level-3", start: topicRef("2", 19) } });
    expect(report.workbook1).toMatchObject({ code: "2-19", stillStarts: !fromAttempt });
    expect(report.path).toMatchObject({ workingGrade: "Grade 2", goal: { levelName: "3" } });
  });

  it("falls back to the committed topic after a planner failure, keeping the goal and hiding projections", async () => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-2", sheetId: "topic-19-sheet-1", fromAttempt: false } });
    deps.snapshot.mockResolvedValue({ invalid: true });
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({
      plan: null, workbook1: { code: "2-19", stillStarts: true },
      path: { goal: { label: "Grade 3" }, months: null, steps: [], stretchTopics: null },
    });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_failed");
  });

  it("hides the Workbook 1 line when a saved start cannot be matched to a live topic", async () => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-2", sheetId: "s-2-5", fromAttempt: false } });
    deps.liveLevels.mockRejectedValue(new Error("down"));
    const report = await buildReportPlanning(deps, input);
    expect(report.workbook1).toBeNull();
    expect(deps.report).toHaveBeenCalledWith("report_text_missing");
  });

  // UNI-383: an earlier test saved a Level 3 start, no book was made, and the newest test starts the child in Level 2.
  it.each([["live", true], ["not live yet", false]])("drops an earlier Level 3 start once a newer test starts the child in Level 2 (Level 2 %s)", async (_case, levelTwoLive) => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-3", sheetId: "topic-5-sheet-1", fromAttempt: false } });
    if (!levelTwoLive) deps.liveLevels.mockResolvedValue(levels.filter((name) => name !== "2").map(live));
    const report = await buildReportPlanning(deps, { ...input, result: { ...input.result, workingLevel: "level-3" } });
    expect(report.workbook1).toMatchObject({ code: "2-20", levelName: "2", stillStarts: false });
    expect(deps.report).not.toHaveBeenCalled();
  });

  it.each([
    { mode: "live", stale: true },
    { mode: "live", stale: false },
    { mode: "read only", stale: true },
    { mode: "read only", stale: false },
    { mode: "read only without savedPlan", stale: true },
  ])("checks the cached plan's level after dropping the old start ($mode, stale: $stale)", async ({ mode, stale }) => {
    const { plan } = await buildReportPlanning(store(), input);
    if (!plan) throw new Error("Expected a Level 2 plan");
    const cached = stale
      ? { ...plan, start: { ...plan.start, code: "3-5", levelId: "level-3", levelName: "3" } }
      : plan;
    const deps = store(cached);
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-3", sheetId: "topic-5-sheet-1", fromAttempt: false } });
    if (mode !== "live") deps.liveLevels.mockResolvedValue(levels.filter((name) => name !== "2").map(live));
    const report = await buildReportPlanning(mode === "read only without savedPlan" ? { ...deps, savedPlan: undefined } : deps, input);

    expect(report.workbook1).toMatchObject({ code: "2-20", levelId: "level-2", stillStarts: false });
    if (!stale) expect(report.plan).toBe(cached);
    else if (mode === "live") expect(report.plan?.start.levelId).toBe("level-2");
    else expect(report.plan).toBeNull();
    expect(deps.snapshot).toHaveBeenCalledTimes(mode === "live" && stale ? 1 : 0);
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("keeps an earlier start in another level for every start in Level 3 or higher", async () => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "none", committed: { levelId: "level-4", sheetId: "topic-5-sheet-1", fromAttempt: false } });
    const report = await buildReportPlanning(deps, {
      ...input, result: { ...input.result, workingLevel: "level-3", start: topicRef("3", 5) }, topicTitles: { "3-5": "Pinned topic" },
    });
    expect(report.workbook1).toMatchObject({ code: "4-5", levelName: "4", stillStarts: true });
  });

  it("uses the pinned attempt topic when no commitment or live snapshot exists, and plans nothing quietly", async () => {
    const deps = store();
    deps.liveLevels.mockResolvedValue([]);
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({ plan: null, liveSnapshotMatches: false });
    expect(report.workbook1).toMatchObject({ code: "2-20", title: "Pinned last topic", stillStarts: false });
    expect(deps.savedPlan).toHaveBeenCalledOnce();
    expect(deps.planOnce).not.toHaveBeenCalled();
    expect(deps.report).not.toHaveBeenCalled();
  });

  // The start level is not live: no level is live yet (Phase 1, UNI-330), or only other levels are. Nothing is built or
  // claimed, a saved plan stays readable, and none of it is a planning failure.
  it.each<[string, () => ReturnType<typeof live>[]]>([
    ["no level is live", () => []],
    ["only other levels are live", () => levels.filter((name) => name !== "2").map(live)],
  ])("keeps a saved plan readable, and reports nothing, when %s", async (_case, liveNow) => {
    const deps = store();
    const first = await buildReportPlanning(deps, input);
    expect(first.plan).not.toBeNull();
    deps.planOnce.mockClear();
    deps.liveLevels.mockResolvedValue(liveNow());
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({ plan: first.plan, liveSnapshotMatches: false });
    expect(report.workbook1).toMatchObject({ code: "2-20", levelId: "level-2" });
    expect(deps.planOnce).not.toHaveBeenCalled();
    expect(deps.snapshot).toHaveBeenCalledOnce();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("still reports a planning failure when the live catalogue cannot be read and there is no saved plan", async () => {
    const deps = store();
    deps.liveLevels.mockRejectedValue(new Error("down"));
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({ plan: null, workbook1: { code: "2-20", title: "Pinned last topic" } });
    expect(deps.savedPlan).not.toHaveBeenCalled();
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_failed");
  });

  it("keeps a saved plan readable AND reports report_plan_failed when the live catalogue cannot be read", async () => {
    const deps = store();
    const first = await buildReportPlanning(deps, input);
    expect(first.plan).not.toBeNull();
    deps.report.mockClear();
    deps.liveLevels.mockRejectedValue(new Error("down"));
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({ plan: first.plan, liveSnapshotMatches: false });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_failed");
  });

  it("reports a planning failure when the saved plan of a level that is not live cannot be read", async () => {
    const deps = store();
    deps.liveLevels.mockResolvedValue([]);
    deps.savedPlan.mockRejectedValue(new Error("v2 report plan: read"));
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({ plan: null, workbook1: { code: "2-20" } });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_failed");
  });

  it("falls back to planOnce with a build that plans nothing for a store with no savedPlan, and reports nothing", async () => {
    const deps = { ...store(), savedPlan: undefined };
    const first = await buildReportPlanning(deps, input);
    deps.liveLevels.mockResolvedValue([]);
    const kept = await buildReportPlanning(deps, input);
    expect(kept).toMatchObject({ plan: first.plan, liveSnapshotMatches: false });
    expect(deps.snapshot).toHaveBeenCalledOnce();
    const bare = { ...store(), savedPlan: undefined };
    bare.liveLevels.mockResolvedValue([]);
    expect(await buildReportPlanning(bare, input)).toMatchObject({ plan: null, workbook1: { code: "2-20" } });
    expect(bare.planOnce).toHaveBeenCalledOnce();
    expect(deps.report).not.toHaveBeenCalled();
    expect(bare.report).not.toHaveBeenCalled();
  });

  it("plans nothing and reports nothing for a level frozen for the test only, when other levels are live (UNI-330)", async () => {
    const deps = store();
    deps.liveLevels.mockResolvedValue(levels.filter((name) => name !== "2").map(live));
    const report = await buildReportPlanning(deps, input);
    expect(deps.savedPlan).toHaveBeenCalledOnce();
    expect(deps.planOnce).not.toHaveBeenCalled();
    expect(deps.snapshot).not.toHaveBeenCalled();
    expect(deps.report).not.toHaveBeenCalled();
    expect(report).toMatchObject({ enrolment: "none", plan: null, liveSnapshotMatches: false });
    expect(report.workbook1).toMatchObject({ code: "2-20", title: "Pinned last topic", levelId: "level-2", stillStarts: false });
  });

  it.each([null, "  "])("omits the Workbook 1 line when its topic has no generator name (%j)", async (title) => {
    const deps = store();
    deps.liveLevels.mockResolvedValue([]);
    const report = await buildReportPlanning(deps, { ...input, topicTitles: title === null ? {} : { "2-20": title } });
    expect(report.workbook1).toBeNull();
    expect(deps.report.mock.calls).toEqual([["report_text_missing"]]);
  });

  it("logs a busy plan and still shows the named fallback topic", async () => {
    const deps = store();
    deps.planOnce.mockResolvedValue({ status: "busy" });
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({
      plan: null, workbook1: { title: "Pinned last topic" }, path: { months: null, steps: [] },
    });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_busy");
  });

  it("reports a missing start as a planning failure, and gives Clear no plan or goal", async () => {
    const deps = store();
    const missing = await buildReportPlanning(deps, { ...input, result: { ...input.result, start: null } });
    expect(missing).toMatchObject({ workbook1: null, plan: null, path: { steps: [], months: null } });
    expect(deps.report).toHaveBeenCalledExactlyOnceWith("report_plan_failed");
    deps.report.mockClear();
    deps.state.mockClear();
    const clear = await buildReportPlanning(deps, { ...input, result: { status: "clear", start: null, workingLevel: null } });
    expect(clear).toMatchObject({ workbook1: null, plan: null, path: { goal: null, steps: [], afterGoal: [] } });
    expect(deps.state).toHaveBeenCalledTimes(1);
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("keeps the goal for an enrolled child and hides the entire road to it", async () => {
    const deps = store();
    deps.state.mockResolvedValue({ enrolment: "existing", committed: null });
    const report = await buildReportPlanning(deps, input);
    expect(report).toMatchObject({
      workbook1: null, plan: null,
      path: { goal: { label: "Grade 3" }, months: null, steps: [], towardGoal: [], afterGoal: [], stretchTopics: null },
    });
    expect(deps.liveLevels).not.toHaveBeenCalled();
    expect(deps.planOnce).not.toHaveBeenCalled();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("uses the actual start to set the goal even if an old result has no measured level", async () => {
    const report = await buildReportPlanning(store(), { ...input, result: { status: "placed", start: input.result.start } });
    expect(report).toMatchObject({ workbook1: { code: "2-20" }, path: { goal: { label: "Grade 3" }, steps: [{ topics: [{ code: "2-20" }] }] } });
  });
});

describe("report goal and path", () => {
  const topicsByLevel = new Map(levels.map((level) => [level, topicsOf(level)]));
  const start = (level: string, index: number): ReportStart => ({
    levelId: `level-${level}`, levelName: level, ...topicsOf(level)[index - 1], index, total: 20,
  });
  const path = (level: string, grade: number, from = start(level, 8)) =>
    reportPath({ workingLevelName: level, schoolGrade: grade, start: from, showProjection: true, topicsByLevel });

  it.each([[8, "Grade 8"], [6, "Grade 7"], [4, "Grade 7"]])("sets the Grade 6 goal for school grade %i", (grade, label) => {
    expect(path("6", grade).goal?.label).toBe(label);
  });

  it("rounds up with a one-month minimum and keeps topic order in up to three steps", () => {
    const track = path("6", 8);
    expect(track.months).toBe(2);
    expect(track.steps).toHaveLength(3);
    expect(track.steps.flatMap((step) => step.topics.map(({ code }) => code))).toEqual(topicsOf("6").slice(7).map(({ code }) => code));
    expect(track.towardGoal.map(({ levelName }) => levelName)).toEqual(["6", "7"]);
    expect(path("6", 6, start("6", 20)).steps).toHaveLength(1);
    expect(path("6", 6, start("6", 20)).months).toBe(1);
    expect(path("1", 3, start("1", 1)).months).toBe(3);
    expect(path("11", 11, start("11", 1)).months).toBe(4);
  });

  it("uses 26 books per year at the selected Workbook 1 pace", () => {
    // 19 topics need two months at 9.75 topics/month, or three at 9 topics/month.
    expect(path("2", 3, start("2", 2)).months).toBe(2);
  });

  it("counts the remaining topics below W, including the saved start topic", () => {
    const report = path("12", 12, start("11", 19));
    expect(report.steps.flatMap(({ topics }) => topics)).toEqual([...topicsOf("11").slice(18), ...topicsOf("12")]);
    expect(report.months).toBe(5);
  });

  it("keeps topics from the available starting grade when the measured grade has no live book", () => {
    const report = reportPath({
      workingLevelName: "4", schoolGrade: 4, start: start("3", 19), showProjection: true,
      topicsByLevel: new Map([["3", topicsOf("3")], ["5", topicsOf("5")]]),
    });
    expect(report.steps.flatMap(({ topics }) => topics.map(({ code }) => code))).toEqual(["3-19", "3-20"]);
    expect(report).toMatchObject({ months: null, stopsAt: "4" });
  });

  it("starts the track and projection at a saved start above W", () => {
    const report = path("5", 5, start("7", 19));
    expect(report.goal?.label).toBe("Grade 6");
    expect(report.workingGrade).toBe("Grade 5");
    expect(report.towardGoal.map(({ levelName }) => levelName)).toEqual(["7"]);
    expect(report.afterGoal[0].levelName).toBe("8");
    expect(report.steps.flatMap(({ topics }) => topics)).toEqual(topicsOf("7").slice(18));
    expect(report.months).toBe(1);
  });

  it.each([[54, 6], [55, null]])("applies the six-month limit to %i topics at nine per month", (topics, expected) => {
    expect(projectionMonths(topics, 9)).toBe(expected);
  });

  it("omits the estimate when the remaining work takes more than six months", () => {
    const longLevel = new Map(topicsByLevel);
    longLevel.set("12", [...topicsOf("12"), ...topicsOf("12").map((topic, i) => ({ ...topic, code: `12-${i + 21}` }))]);
    const result = reportPath({
      workingLevelName: "12", schoolGrade: 12, start: start("12", 1), showProjection: true, topicsByLevel: longLevel,
    });
    expect(result.months).toBeNull();
    expect(result.steps).toHaveLength(3);
  });

  it("continues through Calc 1 and Calc 2, and stops at the first unavailable live level", () => {
    expect(path("12", 12).goal?.label).toBe("Calc 1");
    expect(path("12", 12).afterGoal.map(({ label }) => label)).toEqual(["Calc 1", "Calc 2"]);
    expect(path("Calc 2", 12, start("Calc 2", 20)).stretchTopics).toBe(1);
    const byLevel = new Map(topicsByLevel);
    byLevel.delete("Calc 1");
    expect(reportPath({
      workingLevelName: "12", schoolGrade: 12, start: start("12", 20), showProjection: true, topicsByLevel: byLevel,
    })).toMatchObject({ afterGoal: [], stopsAt: "Calc 1", stretchTopics: 1 });
  });
});


it("estimates a floor start through the whole gap to the goal, within the pace rule", () => {
  const start = { code: "3-1", title: "Whole numbers", levelId: "level-3", levelName: "3", index: 1, total: 20 };
  const family = { workingLevelName: "3", schoolGrade: 5, start, showProjection: true };
  const complete = new Map(["3", "4", "5"].map(level => [level, topicsOf(level)]));
  const path = reportPath({ ...family, topicsByLevel: complete });
  expect(path.months).toBe(3);
  expect(goalMonthsOf(path, start)).toBe(5);
  const missingGrade = new Map([["3", topicsOf("3")], ["5", topicsOf("5")]]);
  expect(goalMonthsOf(reportPath({ ...family, topicsByLevel: missingGrade }), start)).toBeNull();
  expect(goalMonthsOf(reportPath({ ...family, schoolGrade: 6, topicsByLevel: complete }), start)).toBeNull();
});
