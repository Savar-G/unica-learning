import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { GapTopic, Ladder, LevelEvidenceState, PlacementResult, PlacementStatus, ServedQuestion } from "@/lib/assessment-v2";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { answer, DEFAULT_PLACEMENT_RULES, next, result as placementResult, start } from "@/lib/assessment-v2";

vi.mock("server-only", () => ({}));

const { V2ReportCard } = await import("@/components/report-v2");
const { LEVEL_STATE_WORDS, v2ReportView } = await import("./view");
const { buildV2ReportFromStore, loadV2ReportView, regionLabelOf, supabaseTopicTitles } = await import("./server");
const { CA_SUBDIVISIONS, US_SUBDIVISIONS } = await import("@/lib/assessment-v2-attempt/regions");
const { attemptPurchase, opensCardPage, PLAN_PRICES, purchaseCurrency, v2Purchase } = await import("./purchase");
const { memoryBankStore } = await import("@/lib/workbook-v2-bank/memory-store");
const { createClient } = await import("@supabase/supabase-js");
const { frozenBank } = await import("@/lib/assessment-v2-attempt/attempt.fixtures");
const { memoryAssessmentV2Store } = await import("@/lib/assessment-v2-attempt/memory-store");
const { readLadder } = await import("@/lib/workbook-v2-bank/ladder-reader");
type V2ReportInput = import("./view").V2ReportInput;
type V2ReportView = import("./view").V2ReportView;
type V2ReportChild = import("./server").V2ReportChild;
type AttemptV2Flags = import("@/lib/assessment-v2-attempt/types").AttemptV2Flags;

const LEVELS = ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "Calc 1", "Calc 2"].map((name) => ({ levelId: `lvl-${name}`, levelName: name }));
const TITLES: Record<string, string> = { "4-7": "Adding fractions", "4-3": "Place value to 10,000", "3-12": "Equal groups", "Calc 1-2": "Limits", "6-1": "Ratios" };
const ref = (name: string, topic: number) => ({ levelId: `lvl-${name}`, topicId: `${name}-${topic}` });

function evidence(states: Partial<Record<string, LevelEvidenceState>>, rest: LevelEvidenceState = "not-reached") {
  return LEVELS.map(({ levelId, levelName }) => ({ levelId, state: states[levelName] ?? rest }));
}

function result(status: PlacementStatus, over: Partial<PlacementResult> = {}): PlacementResult {
  return {
    rulesVersion: "v2-test", status, start: status === "clear" ? null : ref("4", 7), cutStep: status === "early-sign" ? 3 : null,
    rootCauseStatus: "checked", gapTopics: [], levelEvidence: evidence({ "3": "checked", "4": "not-passed" }), topicStates: [], levels: [], answers: [],
    ...over,
  };
}

function input(over: Partial<V2ReportInput> = {}): V2ReportInput {
  return {
    attemptId: "attempt-1", childName: "Kai", grade: 5, regionLabel: "British Columbia", completedAt: "2026-12-04T20:00:00.000Z",
    timeZone: "America/Vancouver", answeredCount: 28, minutes: 23, reportOnly: false, result: result("placed"), levels: LEVELS, topicTitles: TITLES,
    ...over,
  };
}

const JARGON = /not-assessed|not-asked|not-reached|not-finished|not-passed|passed-test-questions|builds-on|cutStep|rootCause|\bhole\b|lvl-|v2-test|Pagewise|undefined|null|NaN/;
/** Every string a parent can read in the view. */
const textsOf = (view: V2ReportView): string[] => [
  view.headline, view.subline, view.whereText, view.gapsNote, view.factsLine, view.dateLabel, view.regionLabel,
  view.workingLevelLabel ?? "", view.startTopicLabel ?? "", view.earlySignNote ?? "", view.reportOnlyNote ?? "",
  ...view.gaps.flatMap((gap) => [gap.title, gap.levelLabel, gap.reason]),
  ...view.levelFacts.flatMap((fact) => [fact.label, fact.badge, fact.text]),
];
const visibleText = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

function expectPlain(texts: readonly string[]) {
  for (const text of texts) {
    expect(text).not.toMatch(JARGON);
    // A space after every full stop and colon (numbers such as "10,000" have no stop).
    expect(text).not.toMatch(/[.:][A-Za-z]/);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("v2ReportView", () => {
  it.each([
    { grade: 5, start: ref("4", 7), verdict: "behind", line: "Level 4 is below Kai's school grade (Grade 5)." },
    { grade: 4, start: ref("4", 7), verdict: "on", line: "Level 4 matches Kai's school grade (Grade 4)." },
    { grade: 3, start: ref("4", 7), verdict: "ahead", line: "Level 4 is above Kai's school grade (Grade 3)." },
    { grade: 12, start: ref("Calc 1", 2), verdict: "ahead", line: "Calc 1 is above Kai's school grade (Grade 12)." },
  ] as const)("places at the start level and compares it with grade $grade ($verdict)", ({ grade, start, verdict, line }) => {
    const view = v2ReportView(input({ grade, result: result("placed", { start }) }));
    const topic = TITLES[start.topicId];
    const level = start.levelId === "lvl-Calc 1" ? "Calc 1" : "Level 4";
    expect(view.headline).toBe(`Kai is ready to start at ${level} — ${topic}.`);
    expect(view.subline).toContain(line);
    expect(view.verdict).toBe(verdict);
    expect(view.workingLevelLabel).toBe(level);
    expect(view.startTopicLabel).toBe(topic);
    expect(view.earlySignNote).toBeNull();
    expectPlain(textsOf(view));
  });

  it("names Calc 2 as a level, never as Level Calc 2", () => {
    const view = v2ReportView(input({ result: result("placed", { start: { levelId: "lvl-Calc 2", topicId: "Calc 2-5" } }) }));
    expect(view.workingLevelLabel).toBe("Calc 2");
    expect(view.startTopicLabel).toBe("Calc 2, topic 5");
    expect(textsOf(view).join(" ")).not.toContain("Level Calc");
  });

  it("gives an early sign a safe start and says why it will refine, with the test's own question limit", () => {
    const view = v2ReportView(input({ result: result("early-sign"), questionLimit: 40 }));
    expect(view.status).toBe("early-sign");
    expect(view.headline).toBe("Kai is ready to start at Level 4 — Adding fractions.");
    expect(view.earlySignNote).toBe("The test reached its 40-question limit before it checked every topic. This starting point is a safe early sign, and it will become clearer as Kai works through the first pages.");
    expect(v2ReportView(input({ result: result("early-sign"), questionLimit: 30 })).earlySignNote).toContain("30-question limit");
    expectPlain(textsOf(view));
  });

  it("says a Clear cleared the top of the test, with no start topic and no gaps", () => {
    const view = v2ReportView(input({ grade: 12, result: result("clear", { levelEvidence: evidence({}, "mastered") }) }));
    expect(view.headline).toBe("Kai cleared the top of this math test.");
    expect(view.subline).toBe("Kai cleared Calc 2, the highest level this test checks.");
    expect(view.startTopicLabel).toBeNull();
    expect(view.workingLevelLabel).toBeNull();
    expect(view.earlySignNote).toBeNull();
    expect(view.gaps).toEqual([]);
    expectPlain(textsOf(view));
  });

  it.each([
    { name: "no gaps", gaps: [] as GapTopic[], expected: [], note: "No earlier gaps stood out below this starting point." },
    {
      name: "one hole",
      gaps: [{ ...ref("4", 3), source: "hole" }] as GapTopic[],
      expected: [{ title: "Place value to 10,000", levelLabel: "Level 4", reason: "A skill earlier in this level to review first." }],
      note: "One earlier skill to strengthen alongside the starting point.",
    },
    {
      name: "a hole and a builds-on topic",
      gaps: [{ ...ref("4", 3), source: "hole" }, { ...ref("3", 12), source: "builds-on", explains: ref("4", 7) }] as GapTopic[],
      expected: [
        { title: "Place value to 10,000", levelLabel: "Level 4", reason: "A skill earlier in this level to review first." },
        { title: "Equal groups", levelLabel: "Level 3", reason: "An earlier skill that helps with Adding fractions." },
      ],
      note: "Two earlier skills to strengthen alongside the starting point.",
    },
  ])("lists $name in plain words", ({ gaps, expected, note }) => {
    const view = v2ReportView(input({ result: result("placed", { gapTopics: gaps }) }));
    expect(view.gaps).toEqual(expected);
    expect(view.gapsNote).toBe(note);
    expectPlain(textsOf(view));
  });

  it("falls back to a plain topic name when a snapshot gave no title", () => {
    const view = v2ReportView(input({ topicTitles: {}, result: result("placed", { gapTopics: [{ ...ref("3", 12), source: "builds-on", explains: ref("4", 7) }] }) }));
    expect(view.headline).toBe("Kai is ready to start at Level 4 — Level 4, topic 7.");
    expect(view.gaps[0]).toEqual({ title: "Level 3, topic 12", levelLabel: "Level 3", reason: "An earlier skill that helps with Level 4, topic 7." });
  });

  it("shows every level state in a parent's words, and folds runs of skipped or untested levels", () => {
    const view = v2ReportView(input({
      result: result("placed", {
        start: ref("6", 1),
        levelEvidence: evidence({ "3": "not-asked", "4": "not-asked", "5": "not-assessed", "6": "not-passed", "7": "checked", "8": "mastered", "9": "not-finished" }),
      }),
    }));
    expect(view.levelFacts.map(({ label, badge }) => [label, badge])).toEqual([
      ["Level 3 to Level 4", "Skipped"],
      ["Level 5", "Spot-checked"],
      ["Level 6", "Needs practice"],
      ["Level 7", "Strong"],
      ["Level 8", "Mastered"],
      ["Level 9", "Started (early sign)"],
      ["Level 10 to Calc 2", "Not tested"],
    ]);
    expect(Object.values(LEVEL_STATE_WORDS).map((w) => w.badge)).toEqual(["Mastered", "Strong", "Needs practice", "Started (early sign)", "Skipped", "Spot-checked", "Not tested"]);
    expectPlain(textsOf(view));
    expectPlain(Object.values(LEVEL_STATE_WORDS).flatMap((w) => [w.badge, w.text]));
  });

  it("adds the report-only note only for a check-in", () => {
    expect(v2ReportView(input({ reportOnly: true })).reportOnlyNote).toBe("This check-in is for your records and does not change Kai's current workbook plan.");
    expect(v2ReportView(input({ reportOnly: false })).reportOnlyNote).toBeNull();
  });

  it("states the facts line and the date in the family's zone", () => {
    const view = v2ReportView(input({ answeredCount: 1, minutes: 1, completedAt: "2026-12-05T05:00:00.000Z" }));
    expect(view.factsLine).toBe("1 question answered · about 1 min");
    expect(view.dateLabel).toBe("December 4, 2026");
  });

  it("never shows a level by more than one fact, whatever the evidence", () => {
    const state = fc.constantFrom<LevelEvidenceState>("not-asked", "not-assessed", "checked", "mastered", "not-passed", "not-finished", "not-reached");
    fc.assert(fc.property(fc.array(state, { minLength: LEVELS.length, maxLength: LEVELS.length }), (states) => {
      const levelEvidence = LEVELS.map(({ levelId }, i) => ({ levelId, state: states[i] }));
      const facts = v2ReportView(input({ result: result("placed", { levelEvidence }) })).levelFacts;
      const runs = states.filter((s, i) => i === 0 || s !== states[i - 1] || !["not-asked", "not-reached"].includes(s)).length;
      expect(facts).toHaveLength(runs);
      expectPlain(facts.flatMap((f) => [f.label, f.badge, f.text]));
    }));
  });
});

describe("V2ReportCard", () => {
  it.each([
    ["placed", input({ result: result("placed", { gapTopics: [{ ...ref("4", 3), source: "hole" }, { ...ref("3", 12), source: "builds-on", explains: ref("4", 7) }] }) })],
    ["early-sign report-only", input({ reportOnly: true, result: result("early-sign") })],
    ["clear", input({ grade: 12, result: result("clear", { levelEvidence: evidence({}, "mastered") }) })],
  ] as const)("renders a %s report in plain words", (_, given) => {
    const view = v2ReportView(given);
    const html = renderToStaticMarkup(createElement(V2ReportCard, { view }));
    const text = visibleText(html);
    expect(html).toContain("Math placement report");
    expect(text).toContain(view.headline);
    expect(text).toContain("Where to start");
    expect(text).toContain("Skills to strengthen first");
    expect(text).toContain("What the test checked");
    expect(text).toContain("British Columbia");
    expect(text).not.toMatch(JARGON);
    expect(text).not.toMatch(/[.:][A-Za-z]/);
    if (view.earlySignNote) expect(text).toContain(view.earlySignNote);
    if (view.reportOnlyNote) expect(text).toContain(view.reportOnlyNote);
  });

  it("has no way to take the team-only flags", () => {
    const flags: AttemptV2Flags = { answerCount: 9, totalTimeMs: 1, tooFastCount: 7, tooFastRightCount: 7, tooFastShare: 0.77, tooFastQuestionIds: ["q-fast"], totalAwayCount: 3, totalAwayMs: 9, awayQuestionIds: ["q-away"] };
    const view = v2ReportView({ ...input(), ...{ flags } } as V2ReportInput);
    expect(Object.keys(view)).not.toContain("flags");
    const html = renderToStaticMarkup(createElement(V2ReportCard, { view }));
    for (const word of ["q-fast", "q-away", "too fast", "tooFast", "away", "0.77"]) expect(html).not.toContain(word);
  });
});

describe("regionLabelOf", () => {
  it.each([
    [{ province: "BC", country: null, subdivision: null }, "British Columbia"],
    [{ province: "BC", country: "CA", subdivision: "ON" }, "Ontario"],
    [{ province: "other", country: "US", subdivision: "CA" }, "California"],
    [{ province: "other", country: "CA", subdivision: "NS" }, "Nova Scotia"],
    [{ province: "other", country: "US", subdivision: "NS" }, "United States"],
    [{ province: "BC", country: "CA", subdivision: "TX" }, "British Columbia"],
    [{ province: "other", country: "US", subdivision: null }, "United States"],
    [{ province: "other", country: null, subdivision: null }, "Canada"],
  ])("names %o as %s", (child, label) => {
    expect(regionLabelOf(child)).toBe(label);
  });

  it.each([
    ...Object.entries(CA_SUBDIVISIONS).map(([code, name]) => ["CA", code, name]),
    ...Object.entries(US_SUBDIVISIONS).map(([code, name]) => ["US", code, name]),
  ])("names %s %s by its full name, %s", (country, code, name) => {
    for (const province of ["other", "BC", null]) expect(regionLabelOf({ province, country, subdivision: code })).toBe(name);
    expect(regionLabelOf({ province: "other", country, subdivision: code.toLowerCase() })).toBe(name);
  });
});

/** An invented 12-level ladder with the report's level names: six topics a level, key topics 1, 4 and 6. */
function engineLadder(): Ladder {
  return LEVELS.map(({ levelId, levelName }) => ({
    id: levelId,
    name: levelName,
    groups: [1, 2].map((g) => ({
      id: `${levelId}.g${g}`,
      topics: [1, 2, 3].map((n) => {
        const topicId = `${levelName}-${(g - 1) * 3 + n}`;
        return { id: topicId, key: [1, 4, 6].includes((g - 1) * 3 + n), tested: true, buildsOn: [], questions: Array.from({ length: 16 }, (_, q) => ({ id: `${topicId}.q${q}`, prompt: `${topicId} prompt ${q}` })) };
      }),
    })),
  }));
}
const rungOf = (levelId: string) => LEVELS.findIndex((l) => l.levelId === levelId);

/** Runs the real engine with a scripted child; the result and every answer. */
function engineRun(grade: number, child: (question: ServedQuestion, index: number) => boolean) {
  let state = start({ grade, ladder: engineLadder(), rules: DEFAULT_PLACEMENT_RULES, seed: 7 });
  const asked: { question: ServedQuestion; right: boolean }[] = [];
  for (let step = next(state); step !== "finished"; step = next(state)) {
    if (asked.length > 80) throw new Error("the test never finished");
    const right = child(step, asked.length);
    asked.push({ question: step, right });
    state = answer(state, step, right);
  }
  return { outcome: placementResult(state), asked };
}

/** R6 and R4: every country x v1 province pair, with the purchase step the report and the card routes must agree on. */
const CAD_STEP = { kind: "purchase", currency: "CAD", monthly: 79.99 } as const;
const REGION_GRID = (["CA", "US", null] as const).flatMap((country) => (["BC", "AB", "SK", "MB", "ON", "other", null] as const).map((province) => [
  country, province,
  country === "US" ? { kind: "none", reason: "no-price" } as const
    : country === "CA" || (province !== null && province !== "other") ? CAD_STEP : { kind: "none", reason: "no-region" } as const,
] as const));

describe("v2Purchase", () => {
  const CAD_ONLY = PLAN_PRICES;
  const WITH_USD = { CAD: 79.99, USD: 59 };
  const regions = [
    ["British Columbia", { country: "CA", province: "BC" }],
    ["another province", { country: "CA", province: "other" }],
    ["a US state", { country: "US", province: "other" }],
  ] as const;

  it("has no USD price: US price and shipping wait for a founder (R4)", () => {
    expect(PLAN_PRICES.USD).toBeNull();
    expect(PLAN_PRICES.CAD).toBe(79.99);
  });

  // R1: 3 regions x 2 outcomes. With a USD price every region reaches the step, so the region never closes it; with the
  // real prices only the missing USD price stops a US family.
  it.each(regions.flatMap(([place, region]) => (["placed", "early-sign"] as const).map((status) => [place, status, region] as const)))("opens the step in %s for a %s child", (_place, status, region) => {
    const currency = region.country === "US" ? "USD" : "CAD";
    expect(v2Purchase({ status, reportOnly: false, ...region }, WITH_USD)).toEqual({ kind: "purchase", currency, monthly: WITH_USD[currency] });
    expect(v2Purchase({ status, reportOnly: false, ...region }, CAD_ONLY)).toEqual(currency === "USD" ? { kind: "none", reason: "no-price" } : { kind: "purchase", currency, monthly: 79.99 });
  });

  it("opens the card page for a CAD purchase only", () => {
    expect(opensCardPage({ kind: "purchase", currency: "CAD", monthly: 79.99 })).toBe(true);
    expect(opensCardPage({ kind: "purchase", currency: "USD", monthly: 59 })).toBe(false);
    expect(opensCardPage({ kind: "none", reason: "clear" })).toBe(false);
  });

  // R2: a Clear child never gets the step, in any region, whatever the prices and the other inputs.
  it("never opens the step for a Clear child", () => {
    fc.assert(fc.property(
      fc.constantFrom("CA", "US", null, "MX"), fc.constantFrom("BC", "ON", "other", null), fc.boolean(), fc.option(fc.double({ min: 1, max: 500, noNaN: true }), { nil: null }),
      (country, province, reportOnly, usd) => {
        expect(v2Purchase({ status: "clear", reportOnly, country, province }, { CAD: 79.99, USD: usd })).toEqual({ kind: "none", reason: "clear" });
      },
    ));
  });

  it("reads a result with no start topic as Clear, as the report does", () => {
    const child = { country: "CA", province: "BC" };
    expect(attemptPurchase({ result: { status: "placed", start: null }, reportOnly: false }, child)).toEqual({ kind: "none", reason: "clear" });
    expect(attemptPurchase({ result: { status: "early-sign", start: ref("4", 7) }, reportOnly: false }, child)).toEqual({ kind: "purchase", currency: "CAD", monthly: 79.99 });
  });

  it.each([
    [{ country: "CA", province: null }, "CAD"], [{ country: null, province: "ON" }, "CAD"], [{ country: "US", province: "other" }, "USD"],
    [{ country: null, province: "other" }, null], [{ country: null, province: null }, null], [{ country: "MX", province: "other" }, null],
  ] as const)("names the currency of %j: %s", (child, currency) => {
    expect(purchaseCurrency(child)).toBe(currency);
    if (!currency) expect(v2Purchase({ status: "placed", reportOnly: false, ...child }, WITH_USD)).toEqual({ kind: "none", reason: "no-region" });
  });

  // R6: CAD needs positive evidence. The Add child form saves a v1 province and no country, so (null, "other") may be a
  // US family: no region, no step. The reviewer's case is the row (null, "other").
  it.each(REGION_GRID)("decides the step of a child in country %s, province %s: %j", (country, province, purchase) => {
    for (const status of ["placed", "early-sign"] as const) expect(v2Purchase({ status, reportOnly: false, country, province })).toEqual(purchase);
  });
});

describe("the report of a real engine run", () => {
  it("calls a level mastered after a 4-of-5 check 'passed the checks', never 'all right'", () => {
    // Knows up to Level 7, but misses the first question of each Level 7 topic: the probe fails, then every key topic
    // passes its check, one of them 4 of 5.
    const seen = new Map<string, number>();
    const { outcome, asked } = engineRun(5, (q) => {
      const before = seen.get(q.topicId) ?? 0;
      seen.set(q.topicId, before + 1);
      return !(q.levelId === "lvl-7" && before === 0) && rungOf(q.levelId) <= rungOf("lvl-7");
    });
    expect(outcome.levelEvidence.find((e) => e.levelId === "lvl-7")?.state).toBe("mastered");
    const sixes = asked.filter((a) => a.question.topicId === "7-6").map((a) => a.right);
    expect(sixes.filter(Boolean)).toHaveLength(4);
    expect(sixes.filter((r) => !r)).toHaveLength(1);
    const view = v2ReportView(input({ result: outcome, answeredCount: asked.length }));
    expect(view.levelFacts.find((f) => f.label === "Level 7")).toEqual({ label: "Level 7", state: "mastered", badge: "Mastered", text: "Passed the checks for this level's key topics." });
    expect(textsOf(view).join(" ")).not.toMatch(/all key topics right|every key topic right/i);
    expectPlain(textsOf(view));
  });

  it("says a Clear reached past the highest level without claiming the skipped lower levels were checked", () => {
    const { outcome, asked } = engineRun(5, () => true);
    expect(outcome.status).toBe("clear");
    expect(outcome.levelEvidence.some((e) => e.state === "not-asked")).toBe(true);
    const view = v2ReportView(input({ grade: 5, result: outcome, answeredCount: asked.length }));
    expect(view.headline).toBe("Kai cleared the top of this math test.");
    expect(view.subline).toBe("Kai cleared Calc 2, the highest level this test checks.");
    expect(view.levelFacts.some((f) => f.badge === "Skipped")).toBe(true);
    expect(textsOf(view).join(" ")).not.toMatch(/every level|all levels/i);
    expectPlain(textsOf(view));
  });
});

describe("buildV2ReportFromStore", () => {
  let bank: MemoryBankStore;
  let two: Record<string, unknown>;
  let three: Record<string, unknown>;
  beforeAll(async () => {
    ({ bank, two, three } = await frozenBank());
  }, 180_000);

  const PARENT = "parent-1";
  const CHILD: V2ReportChild = { firstName: "Leah", province: "BC", country: "CA", subdivision: null, postal: "V5K 0A1", timeZone: null };

  async function seeded(over: { status?: "completed" | "in_progress" | "expired"; parentId?: string | null; childId?: string | null; reportOnly?: boolean; outcome?: PlacementStatus; child?: Partial<V2ReportChild> } = {}) {
    const ladder = await readLadder(bank);
    if (!ladder.ok) throw new Error(ladder.problems.join("\n"));
    const store = memoryAssessmentV2Store();
    const id = await store.insertAttempt({
      accessTokenHash: "0".repeat(64), grade: 3, seed: 1, rulesVersion: "v2-test", rules: DEFAULT_PLACEMENT_RULES,
      ladderVersions: [...ladder.versions].reverse(), startedAt: "2026-12-04T19:00:00.000Z", resumeUntil: "2026-12-05T19:00:00.000Z",
    });
    const [low, high] = ladder.versions;
    const topicOf = (levelId: string, n: number) => ({ levelId, topicId: `${ladder.versions.find((v) => v.levelId === levelId)!.levelName}-${n}` });
    const outcome = over.outcome ?? "placed";
    const placement: PlacementResult = {
      rulesVersion: "v2-test", status: outcome, start: outcome === "clear" ? null : topicOf(high.levelId, 8), cutStep: null, rootCauseStatus: "checked",
      gapTopics: [{ ...topicOf(low.levelId, 7), source: "builds-on", explains: topicOf(high.levelId, 8) }],
      levelEvidence: [{ levelId: low.levelId, state: "not-assessed" }, { levelId: high.levelId, state: "not-passed" }], topicStates: [], levels: [], answers: [],
    };
    for (const [position, timeMs] of [[0, 50_000], [1, 70_000]] as const) {
      await store.insertAnswer(id, { position, levelId: high.levelId, topicId: "3-1", questionId: `q${position}`, boxes: ["1"], right: true, timeMs, awayCount: 0, awayMs: 0, answeredAt: "2026-12-04T19:10:00.000Z" }, { resumeUntil: "2026-12-05T19:10:00.000Z", now: "2026-12-04T19:10:00.000Z" });
    }
    const flags: AttemptV2Flags = { answerCount: 2, totalTimeMs: 120_000, tooFastCount: 0, tooFastRightCount: 0, tooFastShare: 0, tooFastQuestionIds: [], totalAwayCount: 0, totalAwayMs: 0, awayQuestionIds: [] };
    await store.completeAttempt(id, { completedAt: "2026-12-04T20:00:00.000Z", result: placement, flags });
    const row = store.attempts.get(id)!;
    store.attempts.set(id, { ...row, status: over.status ?? "completed", parentId: over.parentId === undefined ? PARENT : over.parentId, childId: over.childId === undefined ? "child-1" : over.childId, reportOnly: over.reportOnly ?? true });
    const reads: [string, string][] = [];
    const childReader = async (parentId: string, childId: string) => {
      reads.push([parentId, childId]);
      return parentId === PARENT && childId === "child-1" ? { ...CHILD, ...over.child } : null;
    };
    return { store, id, childReader, reads, low, high };
  }

  it("loads a completed attempt this parent claimed, with titles from its pinned snapshots", async () => {
    const { store, id, childReader, reads } = await seeded();
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    const titleOf = (code: string) => String(([two, three].flatMap((d) => d.topics as Record<string, unknown>[])).find((t) => t.code === code)?.title);
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.childId).toBe("child-1");
    expect(loaded.report.attemptId).toBe(id);
    expect(reads).toEqual([[PARENT, "child-1"]]);
    const { view } = loaded.report;
    expect(view.childName).toBe("Leah");
    expect(view.regionLabel).toBe("British Columbia");
    expect([titleOf("3-8"), titleOf("2-7")]).not.toContain("undefined");
    expect(view.headline).toBe(`Leah is ready to start at Level 3 — ${titleOf("3-8")}.`);
    expect(view.gaps).toEqual([{ title: titleOf("2-7"), levelLabel: "Level 2", reason: `An earlier skill that helps with ${titleOf("3-8")}.` }]);
    expect(view.levelFacts.map((f) => f.label)).toEqual(["Level 2", "Level 3"]);
    expect(view.factsLine).toBe("2 questions answered · about 2 min");
    expect(view.reportOnlyNote).not.toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/tooFast|away/i);
  });

  // UNI-324 R1, R2, R4: the purchase step of each region and outcome, as the report page and the card routes read it.
  it.each([
    ["British Columbia", { country: "CA", subdivision: "BC", province: "BC" }, "placed", { kind: "purchase", currency: "CAD", monthly: 79.99 }],
    ["British Columbia", { country: "CA", subdivision: "BC", province: "BC" }, "early-sign", { kind: "purchase", currency: "CAD", monthly: 79.99 }],
    ["Quebec", { country: "CA", subdivision: "QC", province: "other" }, "placed", { kind: "purchase", currency: "CAD", monthly: 79.99 }],
    ["Quebec", { country: "CA", subdivision: "QC", province: "other" }, "early-sign", { kind: "purchase", currency: "CAD", monthly: 79.99 }],
    ["California", { country: "US", subdivision: "CA", province: "other" }, "placed", { kind: "none", reason: "no-price" }],
    ["California", { country: "US", subdivision: "CA", province: "other" }, "early-sign", { kind: "none", reason: "no-price" }],
    ["British Columbia", { country: "CA", subdivision: "BC", province: "BC" }, "clear", { kind: "none", reason: "clear" }],
    ["California", { country: "US", subdivision: "CA", province: "other" }, "clear", { kind: "none", reason: "clear" }],
  ] as const)("gives a child in %s (%s) the purchase step %j", async (_place, child, outcome, purchase) => {
    const { store, id, childReader } = await seeded({ reportOnly: false, outcome, child });
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.purchase).toEqual(purchase);
    expect(loaded.report.view.status).toBe(outcome);
  });

  it.each(REGION_GRID)("loads the report of a child in country %s, province %s with the step %j (R6)", async (country, province, purchase) => {
    const { store, id, childReader } = await seeded({ reportOnly: false, child: { country, province, subdivision: null } });
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.purchase).toEqual(purchase);
    expect(opensCardPage(loaded.report.purchase)).toBe(purchase.kind === "purchase");
  });

  it("gives a check-in for a child who has a v2 book no purchase step", async () => {
    const { store, id, childReader } = await seeded({ reportOnly: true });
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.purchase).toEqual({ kind: "none", reason: "report-only" });
  });

  it.each([
    ["another parent's attempt", { parentId: "parent-2", childId: "child-9" }],
    ["an unclaimed attempt", { parentId: null, childId: null }],
    ["an attempt in progress", { status: "in_progress" as const }],
    ["an expired attempt", { status: "expired" as const }],
  ])("refuses %s", async (_, over) => {
    const { store, id, childReader, reads } = await seeded(over);
    expect(await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id })).toEqual({ status: "not_found" });
    expect(reads).toEqual([]);
  });

  it("refuses an id with no attempt, and a child that is not this parent's", async () => {
    const { store, id, childReader } = await seeded({ childId: "child-2" });
    expect(await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: "missing" })).toEqual({ status: "not_found" });
    expect(await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id })).toEqual({ status: "not_found" });
  });

  it("reads titles only from the snapshots of the levels the result names, each once", async () => {
    const { store, id, childReader, low, high } = await seeded();
    const asked: string[][] = [];
    const readTopicTitles = async (ids: readonly string[]) => { asked.push([...ids]); return {}; };
    await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, readTopicTitles, childReader, parentId: PARENT, attemptId: id });
    expect(asked.map((ids) => [...ids].sort())).toEqual([[low.snapshotId, high.snapshotId].sort()]);
    const row = store.attempts.get(id)!;
    store.attempts.set(id, { ...row, result: { ...row.result!, gapTopics: [] } });
    await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, readTopicTitles, childReader, parentId: PARENT, attemptId: id });
    expect(asked[1]).toEqual([high.snapshotId]);
    store.attempts.set(id, { ...row, result: { ...row.result!, status: "clear", start: null, gapTopics: [] } });
    await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, readTopicTitles, childReader, parentId: PARENT, attemptId: id });
    expect(asked[2]).toEqual([]);
  });

  it("fails honestly, never with titles quietly missing, when a pinned snapshot cannot be read", async () => {
    const { store, id, childReader } = await seeded();
    await expect(buildV2ReportFromStore({ attemptStore: store, bankStore: memoryBankStore(), childReader, parentId: PARENT, attemptId: id })).rejects.toThrow(/pinned snapshot/);
  });
});

describe("supabaseTopicTitles", () => {
  const reader = (reply: (url: URL) => Response, urls: URL[] = []) => supabaseTopicTitles(createClient("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (input: string | URL | Request) => { const url = new URL(input instanceof Request ? input.url : String(input)); urls.push(url); return reply(url); } },
  }));

  it("reads only the topic rows of the given snapshots, in one query", async () => {
    const urls: URL[] = [];
    const read = reader(() => Response.json([
      { snapshot_id: "s1", code: "3-8", title: "Area" }, { snapshot_id: "s1", code: "3-9", title: null }, { snapshot_id: "s2", code: "2-7", title: "Arrays" },
    ]), urls);
    expect(await read(["s1", "s2"])).toEqual({ "3-8": "Area", "2-7": "Arrays" });
    expect(urls).toHaveLength(1);
    expect(urls[0].pathname).toBe("/rest/v1/bank_snapshot_items");
    expect(urls[0].searchParams.get("kind")).toBe("eq.topic");
    expect(urls[0].searchParams.get("snapshot_id")).toBe("in.(s1,s2)");
    expect(urls[0].searchParams.get("select")).not.toMatch(/sheet|content,|\*/);
    expect(await read([])).toEqual({});
    expect(urls).toHaveLength(1);
  });

  it("throws on a database error and on a snapshot with no topic rows, never giving titles quietly missing", async () => {
    await expect(reader(() => Response.json({ code: "57014", message: "timeout" }, { status: 500 }))(["s1"])).rejects.toThrow(/timeout/);
    await expect(reader(() => Response.json([{ snapshot_id: "s1", code: "3-8", title: "Area" }]))(["s1", "s2"])).rejects.toThrow(/pinned snapshot s2/);
  });
});

describe("loadV2ReportView", () => {
  const ATTEMPT = "33333333-3333-4333-8333-333333333333";
  /** A secret-key client whose every read gets `reply`. */
  const clientAnswering = (reply: () => Response) => createClient<import("@/lib/database").Database>("https://fixture.invalid", "synthetic-key", { auth: { persistSession: false }, global: { fetch: async () => reply() } });

  it.each([
    ["a database error", () => Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 })],
    ["a network failure", () => { throw new TypeError("fetch failed"); }],
  ])("is unavailable, not not_found, on %s", async (_, reply) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadV2ReportView(clientAnswering(reply), "parent-1", ATTEMPT)).toEqual({ status: "unavailable" });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("is unavailable without the secret key, and not_found for an id with no attempt", async () => {
    expect(await loadV2ReportView(null, "parent-1", ATTEMPT)).toEqual({ status: "unavailable" });
    expect(await loadV2ReportView(clientAnswering(() => Response.json([])), "parent-1", ATTEMPT)).toEqual({ status: "not_found" });
  });
});
