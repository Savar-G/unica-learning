import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, DEFAULT_PLACEMENT_RULES, next, result, start } from "@/lib/assessment-v2";
import { v2ReportView } from "@/lib/assessment-v2-report/view";
import { readLadder, readLadderAtVersions } from "@/lib/workbook-v2-bank/ladder-reader";
import { freezeTestLevel } from "@/lib/workbook-v2-bank/freeze-level";
import { testOnlyDraft, withOwnPrompts } from "@/lib/workbook-v2-bank/freeze.fixtures";
import { importDraft } from "@/lib/workbook-v2-bank/import-draft";
import { memoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { named } from "@/lib/workbook-v2-bank/store.fixtures";
import { levelIdOf } from "./attempt.fixtures";
import { placementLiveGrades, placementLiveLevels } from "./live-levels";
import { memoryAssessmentV2Store } from "./memory-store";
import { publicQuestion } from "./replay";
import { startAttemptRoute } from "./routes";
import { prepareAttempt, readAttempt, startAnonymousAttempt, submitAttemptAnswer } from "./service";
import { hashAttemptToken } from "./token";

const bank = memoryBankStore();
const drafts = Array.from({ length: 9 }, (_, i) => {
  const name = String(i + 2);
  const draft = named(testOnlyDraft(`range-${name}`), name);
  const topics = draft.topics as Record<string, unknown>[];
  for (const topic of topics) delete topic.buildsOn;
  if (name === "3") topics[0].buildsOn = ["2-20"];
  return withOwnPrompts(draft, `L${name}`);
});
const levelId = (level: number) => levelIdOf(drafts[level - 2]);
const now = () => Date.parse("2026-12-06T18:00:00Z");
const newToken = () => "test-token";
const deps = { bankStore: bank, now, newSeed: () => 7, newToken };

beforeEach(() => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", undefined);
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", undefined);
});
afterEach(() => vi.unstubAllEnvs());

it.each(["8-3", "0-8", "3", "3-8.5", ""])("rejects a malformed live range %j", (value) => {
  expect(placementLiveLevels(value)).toBeNull();
});

it("defaults to Grades 3 through 6", () => {
  expect(placementLiveLevels()).toEqual({ lower: 3, upper: 6 });
});

it.each([
  { levels: "3-6", grades: undefined, expected: { lower: 3, upper: 6 } },
  { levels: "3-8", grades: undefined, expected: { lower: 3, upper: 8 } },
  { levels: "3-10", grades: undefined, expected: { lower: 3, upper: 8 } },
  { levels: "3-10", grades: "3-9", expected: { lower: 3, upper: 9 } },
  { levels: "3-8", grades: "3-9", expected: { lower: 3, upper: 8 } },
  { levels: "3-10", grades: "9-3", expected: null },
])("resolves admission for levels $levels and grades $grades", ({ levels, grades, expected }) => {
  expect(placementLiveGrades({
    ASSESSMENT_V2_LIVE_LEVELS: levels, ASSESSMENT_V2_LIVE_GRADES: grades,
  })).toEqual(expected);
});

it.each([
  { levels: "2-8", grades: undefined }, { levels: "2-8", grades: "" }, { levels: "2-8", grades: "off" }, { levels: "2-8", grades: "2-8" },
  { levels: "2-8", grades: "1-8" }, { levels: "1-8", grades: "1-12" }, { levels: "2-2", grades: "2-2" }, { levels: "2-8", grades: "2" },
])("never opens a grade below 3 for levels $levels and grades $grades", async ({ levels, grades }) => {
  const env = { ASSESSMENT_V2_LIVE_LEVELS: levels, ASSESSMENT_V2_LIVE_GRADES: grades };
  expect(placementLiveGrades(env)?.lower ?? 3).toBe(3);
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", levels);
  vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", grades);
  for (const grade of [1, 2]) {
    const store = memoryAssessmentV2Store();
    const insertAttempt = vi.spyOn(store, "insertAttempt"), readSnapshots = vi.fn(bank.readSnapshots);
    const response = await startAttemptRoute(new Request("https://example.invalid/api/assessment-v2/attempts", { method: "POST", body: JSON.stringify({ grade }) }),
      async () => ({ open: true, parentId: null }), () => ({ ...deps, bankStore: { ...bank, readSnapshots }, store }));
    expect(response.status).toBe(placementLiveGrades(env) ? 400 : 503);
    expect(readSnapshots).not.toHaveBeenCalled();
    expect(insertAttempt).not.toHaveBeenCalled();
  }
});

it("opens Grades 3 to 8 when Level 2 joins the levels and the grades setting is missing", () => {
  expect(placementLiveGrades({ ASSESSMENT_V2_LIVE_LEVELS: "2-8" })).toEqual({ lower: 3, upper: 8 });
});

it.each(["3-6", "3-8"])("rejects a grade above %s before reading the bank or writing an attempt", async (range) => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", range);
  const nextGrade = Number(range.at(-1)) + 1;
  const request = new Request("https://example.invalid/api/assessment-v2/attempts", {
    method: "POST", body: JSON.stringify({ grade: nextGrade }),
  });
  const deps = vi.fn();
  const response = await startAttemptRoute(request, async () => ({ open: true, parentId: null }), deps);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "grade_not_open" });
  expect(deps).not.toHaveBeenCalled();
});

describe("new placement on a frozen live range", () => {
  beforeEach(() => vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-8"));

  beforeAll(async () => {
    for (const draft of drafts) {
      const imported = await importDraft(draft, bank);
      if (!imported.ok) throw new Error(imported.problems.join("\n"));
      const frozen = await freezeTestLevel(bank, levelIdOf(draft), { frozenBy: "Test admin" });
      if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
    }
  }, 180_000);

  it.each([
    { upper: 6, levels: [3, 4, 5, 6] },
    { upper: 8, levels: [3, 4, 5, 6, 7, 8] },
  ])("uses only the 3–$upper snapshots, before question ownership and link resolution", async ({ upper, levels }) => {
    const readSnapshots = vi.fn(bank.readSnapshots);
    const read = await readLadder({ ...bank, readSnapshots }, { lower: 3, upper });
    if (!read.ok) throw new Error(read.problems.join("\n"));
    expect(read.versions.map(({ levelName }) => levelName)).toEqual(levels.map(String));
    expect(readSnapshots.mock.calls.flat()).toEqual(levels.map(levelId));
    expect(read.ladder[0].groups[0].topics[0]).toMatchObject({ id: "3-1", buildsOn: [] });
  });

  it.each([
    { grade: 3, right: false, first: 3 },
    { grade: 12, right: true, first: 8 },
  ])("places Grade $grade within the live band and reports the boundary", async ({ grade, right, first }) => {
    const prepared = await prepareAttempt(grade, deps);
    if (!prepared.ok) throw new Error(prepared.message);
    const { attempt, question } = prepared;
    expect(attempt.grade).toBe(grade);
    expect(attempt.rules.liveLevels).toEqual({ lower: 3, upper: 8 });
    expect(question.levelId).toBe(levelId(first));
    const read = await readLadderAtVersions(bank, attempt.ladderVersions);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    let state = start({ grade, seed: attempt.seed, rules: attempt.rules, ladder: read.ladder });
    for (let served = next(state); served !== "finished"; served = next(state)) {
      state = answer(state, served, right);
    }
    const placement = result(state);
    expect(placement.start).toEqual(right ? null : { levelId: levelId(3), topicId: "3-1" });
    expect(placement.status).toBe(right ? "clear" : "placed");
    const view = v2ReportView({
      attemptId: "test", grade, result: placement, levels: read.versions, liveLevels: attempt.rules.liveLevels,
      topicTitles: { "3-1": "Whole numbers" }, regionLabel: null, completedAt: new Date(now()).toISOString(),
      answeredCount: placement.answers.length, minutes: 3, reportOnly: false,
    });
    if (right) {
      expect(view.headline).toBe("Passed Level 8.");
      expect(view.subline).toBe("Your child passed the highest level checked in this test.");
    } else {
      expect(view.headline).toBe("Level 3 looks like the right place for your child to start.");
      expect(view.startTopicLabel).toBe("Whole numbers");
      expect(view.whereText).toContain("Your child starts at Level 3 with Whole numbers.");
    }
  });

  const requestGrade = (store: ReturnType<typeof memoryAssessmentV2Store>, grade: number) => startAttemptRoute(
    new Request("https://example.invalid/api/assessment-v2/attempts", { method: "POST", body: JSON.stringify({ grade }) }),
    async () => ({ open: true, parentId: null }),
    () => ({ ...deps, store }),
  );

  const startGrade = async (grade: number) => {
    const store = memoryAssessmentV2Store();
    const response = await requestGrade(store, grade);
    expect(response.status).toBe(201);
    const { attemptId, question } = await response.json();
    const stored = await store.readAttempt(attemptId);
    if (!stored) throw new Error("Expected a stored attempt");
    const read = await readLadderAtVersions(bank, stored.attempt.ladderVersions);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    return { attempt: stored.attempt, question, read };
  };

  it.each([undefined, "3-6", "3-8"])("keeps the exact previous start on live range %s", async (range) => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", range);
    const { attempt, question, read } = await startGrade(3);
    const upper = range === "3-8" ? 8 : 6;
    const rules = {
      ...DEFAULT_PLACEMENT_RULES,
      version: `${DEFAULT_PLACEMENT_RULES.version}/levels-3-${upper}`,
      liveLevels: { lower: 3, upper },
    };
    expect(attempt.rules).toEqual(rules);
    expect(attempt.rulesVersion).toBe(rules.version);
    expect(attempt.ladderVersions.map(({ levelName }) => Number(levelName))).toEqual(
      Array.from({ length: upper - 2 }, (_, index) => index + 3),
    );
    const old = next(start({ grade: 3, seed: attempt.seed, rules, ladder: read.ladder }));
    if (old === "finished") throw new Error("Expected the historical first question");
    expect(question).toEqual(JSON.parse(JSON.stringify(publicQuestion(old, read))));
  });

  it.each([3, 4, 5, 6, 7, 8])("keeps Grade %i's first question with Level 2 open", async (grade) => {
    const today = await startGrade(grade);
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-8");
    const opened = await startGrade(grade);
    expect(today.question.levelId).toBe(levelId(Math.max(3, grade - 1)));
    expect(opened.question).toEqual(today.question);
  });

  it("does not start an attempt if the live range is invalid", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-unknown");
    const store = memoryAssessmentV2Store();
    expect((await requestGrade(store, 3)).status).toBe(503);
    expect(store.attempts.size).toBe(0);
  });

  const take = (
    { attempt, read }: Awaited<ReturnType<typeof startGrade>>,
    right: (topic: string, alreadyAsked: readonly string[]) => boolean,
  ) => {
    let state = start({ grade: 3, seed: attempt.seed, rules: attempt.rules, ladder: read.ladder });
    const asked: string[] = [];
    for (let served = next(state); served !== "finished"; served = next(state)) {
      state = answer(state, served, right(served.topicId, asked));
      asked.push(served.topicId);
    }
    return { asked, placement: result(state) };
  };

  it("saves rule 2 and crosses into Level 2 only after the topic check fails", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-8");
    const started = await startGrade(3);
    expect(started.question.levelId).toBe(levelId(3));
    expect(started.attempt.rules).toEqual({
      ...DEFAULT_PLACEMENT_RULES,
      version: `${DEFAULT_PLACEMENT_RULES.version}/line-3-topic-check/levels-2-8`,
      liveLevels: { lower: 2, upper: 8 },
      lowerLine: { level: 3, crossing: "topic-check" },
    });
    expect(started.attempt.rulesVersion).toBe(started.attempt.rules.version);
    const oneSlip = take(started, (topic, asked) => topic.startsWith("2-") && (topic !== "2-20" || asked.includes(topic)));
    expect(oneSlip.asked.filter((topic) => topic === "2-20").length).toBeGreaterThanOrEqual(3);
    expect(oneSlip.placement.start).toEqual({ levelId: levelId(3), topicId: "3-1" });
    const failedCheck = take(started, (topic, asked) => topic.startsWith("2-") && (topic !== "2-20" || !asked.includes(topic)));
    expect(failedCheck.asked.filter((topic) => topic === "2-20").length).toBeGreaterThanOrEqual(3);
    expect(failedCheck.placement.start?.levelId).toBe(levelId(2));
  });

  it("stays in Level 3 when the safety net interrupts the topic check across the line", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-8");
    const started = await startGrade(3);
    const child = (topic: string) => topic.startsWith("2-");
    const normal = take(started, child);
    const firstAtBoundary = normal.asked.indexOf("2-20");
    const nextAtBoundary = normal.asked.indexOf("2-20", firstAtBoundary + 1);
    expect(nextAtBoundary).toBeGreaterThan(firstAtBoundary);

    const safetyNetQuestions = DEFAULT_PLACEMENT_RULES.safetyNetQuestions;
    DEFAULT_PLACEMENT_RULES.safetyNetQuestions = nextAtBoundary;
    try {
      const stopped = await startGrade(3);
      expect(stopped.attempt.rules.safetyNetQuestions).toBe(nextAtBoundary);
      expect(take(stopped, child).placement).toMatchObject({
        status: "early-sign", start: { levelId: levelId(3), topicId: "3-1" },
      });
    } finally {
      DEFAULT_PLACEMENT_RULES.safetyNetQuestions = safetyNetQuestions;
    }
  });

  it("resumes a saved Level 2 range that had no line in its pinned rules", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-8");
    const started = await startGrade(3);
    const version = `${DEFAULT_PLACEMENT_RULES.version}/levels-2-8`;
    const rules = { ...DEFAULT_PLACEMENT_RULES, version, liveLevels: { lower: 2, upper: 8 } };
    const store = memoryAssessmentV2Store();
    const attemptId = await store.insertAttempt({ ...started.attempt, rules, rulesVersion: version });
    const before = next(start({ grade: 3, seed: started.attempt.seed, rules, ladder: started.read.ladder }));
    if (before === "finished") throw new Error("Expected the historical first question");
    expect(before.levelId).toBe(levelId(2));
    const caller = { ...deps, store, attemptId, token: newToken() };
    expect(await readAttempt(caller)).toMatchObject({
      ok: true, view: { status: "in_progress", question: publicQuestion(before, started.read) },
    });
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-6");
    expect(await readAttempt(caller)).toMatchObject({
      ok: true, view: { status: "in_progress", question: publicQuestion(before, started.read) },
    });
    expect((await store.readAttempt(attemptId))?.attempt).toMatchObject({ rules, rulesVersion: version });
  });

  describe("with Levels 3–10 and Grades 3–9", () => {
    beforeEach(() => {
      vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-10");
      vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-9");
    });

    const requestStart = (grade: number, store = memoryAssessmentV2Store()) => startAttemptRoute(
      new Request("https://example.invalid/api/assessment-v2/attempts", { method: "POST", body: JSON.stringify({ grade }) }),
      async () => ({ open: true, parentId: null }),
      () => ({ ...deps, store }),
    );

    it.each([3, 4, 5, 6, 7, 8, 9])("starts a new pinned attempt for Grade %i", async (grade) => {
      const store = memoryAssessmentV2Store();
      const response = await requestStart(grade, store);
      expect(response.status).toBe(201);
      const { attemptId, question } = await response.json();
      expect(question.levelId).toBe(levelId(Math.max(3, grade - 1)));
      expect((await store.readAttempt(attemptId))?.attempt).toMatchObject({
        rulesVersion: DEFAULT_PLACEMENT_RULES.version + "/levels-3-10",
        rules: { liveLevels: { lower: 3, upper: 10 } },
      });
    });

    it.each([10, 11, 12])("keeps Grade %i on the waitlist", async (grade) => {
      const response = await requestStart(grade);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "grade_not_open" });
    });

    it.each([9, 10, null])("continues past Level 8 in one run and places at %s (null is Clear)", async (firstMiss) => {
      const prepared = await prepareAttempt(9, deps);
      if (!prepared.ok) throw new Error(prepared.message);
      const { attempt } = prepared;
      const read = await readLadderAtVersions(bank, attempt.ladderVersions);
      if (!read.ok) throw new Error(read.problems.join("\n"));
      let state = start({ grade: 9, seed: attempt.seed, rules: attempt.rules, ladder: read.ladder });
      const asked = new Set<string>();
      for (let served = next(state); served !== "finished"; served = next(state)) {
        asked.add(served.levelId);
        const level = read.versions.find(({ levelId }) => levelId === served.levelId)?.levelName;
        state = answer(state, served, firstMiss === null || Number(level) < firstMiss);
      }
      const outcome = result(state);
      expect(asked).toContain(levelId(8));
      expect(asked).toContain(levelId(9));
      if (firstMiss !== 9) expect(asked).toContain(levelId(10));
      expect(outcome.status).toBe(firstMiss === null ? "clear" : "placed");
      expect(outcome.start?.levelId ?? null).toBe(firstMiss === null ? null : levelId(firstMiss));
    });
  });

  it("can admit Grade 10 alone on a ten-level ceiling and keep Grades 11 and 12 closed", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-10");
    vi.stubEnv("ASSESSMENT_V2_LIVE_GRADES", "3-10");
    const store = memoryAssessmentV2Store();
    for (const grade of [10, 11, 12]) {
      const response = await startAttemptRoute(
        new Request("https://example.invalid/api/assessment-v2/attempts", { method: "POST", body: JSON.stringify({ grade }) }),
        async () => ({ open: true, parentId: null }),
        () => ({ ...deps, store }),
      );
      if (grade === 10) {
        expect(response.status).toBe(201);
        const { attemptId, question } = await response.json();
        expect(question.levelId).toBe(levelId(9));
        const saved = await store.readAttempt(attemptId);
        expect(saved?.attempt.ladderVersions.at(-1)?.levelId).toBe(levelId(10));
      } else {
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error: "grade_not_open" });
      }
    }
  });

  it("refuses even an existing grade when the proposed range needs missing Levels 11 and 12", async () => {
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-12");
    expect(await prepareAttempt(5, deps)).toMatchObject({
      ok: false, code: "bank_unavailable", message: expect.stringContaining("missing frozen levels: 11, 12"),
    });
  });

  it("refuses an incomplete configured ladder before claiming a lower ceiling", async () => {
    const incomplete = { ...bank, readSnapshots: (id: string) => id === levelId(8) ? Promise.resolve([]) : bank.readSnapshots(id) };
    expect(await prepareAttempt(7, { ...deps, bankStore: incomplete })).toMatchObject({
      ok: false, code: "bank_unavailable", message: expect.stringContaining("missing frozen levels: 8"),
    });
  });

  it("replays an answered attempt on its stored range after the live floor and ceiling change", async () => {
    const store = memoryAssessmentV2Store();
    const started = await startAnonymousAttempt({ grade: 6, store, ...deps });
    if (!started.ok) throw new Error(started.message);
    const { attemptId, token, question } = started;
    expect(question.levelId).toBe(levelId(5));
    const stored = await store.readAttempt(attemptId);
    if (!stored) throw new Error("Expected a stored attempt");
    const pinned = await readLadderAtVersions(bank, stored.attempt.ladderVersions);
    if (!pinned.ok) throw new Error(pinned.problems.join("\n"));
    const caller = { attemptId, token, store, ...deps };
    const answered = await submitAttemptAnswer({
      ...caller, questionId: question.question.id, boxes: pinned.answers[question.question.id].boxes, timeMs: 9_000,
    });
    expect(answered).toMatchObject({ ok: true, view: { status: "in_progress", answeredCount: 1 } });
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "6-9");
    expect(await readAttempt(caller)).toEqual(answered);
    expect(await prepareAttempt(6, deps)).toMatchObject({
      ok: true, attempt: { rules: { liveLevels: { lower: 6, upper: 9 } } }, question: { levelId: levelId(6) },
    });
  });

  it("keeps the original positional probe for a stored attempt with pre-range rules", async () => {
    const read = await readLadder(bank);
    if (!read.ok) throw new Error(read.problems.join("\n"));
    const grade = 6;
    const seed = 7;
    const rules = DEFAULT_PLACEMENT_RULES;
    const store = memoryAssessmentV2Store();
    const attemptId = await store.insertAttempt({
      grade, seed, rules, rulesVersion: rules.version, ladderVersions: read.versions,
      accessTokenHash: hashAttemptToken(newToken()), startedAt: new Date(now()).toISOString(),
      resumeUntil: new Date(now() + 3_600_000).toISOString(),
    });
    const first = next(start({ grade, seed, rules, ladder: read.ladder }));
    if (first === "finished") throw new Error("Expected a historical question");
    expect(first.levelId).toBe(levelId(6));
    const second = next(answer(start({ grade, seed, rules, ladder: read.ladder }), first, true));
    if (second === "finished") throw new Error("Expected a second historical question");
    const caller = { attemptId, token: newToken(), store, ...deps };
    const answered = await submitAttemptAnswer({
      ...caller, questionId: first.question.id, boxes: read.answers[first.question.id].boxes, timeMs: 9_000,
    });
    expect(answered).toMatchObject({ ok: true, view: { status: "in_progress", question: publicQuestion(second, read) } });
    vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "invalid");
    expect(await readAttempt(caller)).toEqual(answered);
  });
});
