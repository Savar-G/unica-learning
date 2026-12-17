import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import type { Database } from "@/lib/database";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { GapTopic, Ladder, LevelEvidenceState, PlacementResult, PlacementStatus, RecordedAnswer, ServedQuestion } from "@/lib/assessment-v2";
import type { MemoryBankStore } from "@/lib/workbook-v2-bank/memory-store";
import { answer, DEFAULT_PLACEMENT_RULES, next, result as placementResult, start } from "@/lib/assessment-v2";
import type { ReportPlanningStore } from "./planning";
import grade3Source from "../../../docs/workbook-v2-levels/level-3/topic-map.json";
import grade4Source from "../../../docs/workbook-v2-levels/level-4/topic-map.json";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const { V2ReportCard } = await import("@/components/report-v2");
const { barPercent, LEVEL_STATE_WORDS, v2ReportView } = await import("./view");
const { buildV2ReportFromStore, buildV2TokenReport, loadV2ReportView, regionLabelOf, supabaseTopicTitles, v2ReportDeps } = await import("./server");
const { supabaseV2ChildReader } = await import("./child-reader");
const { generateAttemptToken, hashAttemptToken } = await import("@/lib/assessment-v2-attempt/token");
const { CA_SUBDIVISIONS, US_SUBDIVISIONS } = await import("@/lib/assessment-v2-attempt/regions");
const { attemptPurchase, opensCardPage, PLAN_PRICES, purchaseCurrency, v2Purchase } = await import("./purchase");
const { memoryBankStore } = await import("@/lib/workbook-v2-bank/memory-store");
const { createClient } = await import("@supabase/supabase-js");
const { frozenBank, importAndFreeze, levelDraft, levelIdOf } = await import("@/lib/assessment-v2-attempt/attempt.fixtures");
const { testOnlyDraft, withOwnPrompts } = await import("@/lib/workbook-v2-bank/freeze.fixtures");
const { memoryAssessmentV2Store } = await import("@/lib/assessment-v2-attempt/memory-store");
const { startAnonymousAttempt, submitAttemptAnswer } = await import("@/lib/assessment-v2-attempt/service");
const { readLadder } = await import("@/lib/workbook-v2-bank/ladder-reader");
const { importDraft } = await import("@/lib/workbook-v2-bank/import-draft");
const { freezeTestLevel } = await import("@/lib/workbook-v2-bank/freeze-level");
const { named } = await import("@/lib/workbook-v2-bank/store.fixtures");
type V2ReportInput = import("./view").V2ReportInput;
type V2ReportView = import("./view").V2ReportView;
type V2ReportChild = import("./child-reader").V2ReportChild;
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
    ...(status === "clear" && { levelEvidence: evidence({ "Calc 2": "mastered" }) }),
    ...over,
  };
}

/** Stored answers: for each level name, `correct` right answers then wrong ones up to `asked`. */
function answersIn(levels: Record<string, readonly [correct: number, asked: number]>): RecordedAnswer[] {
  return Object.entries(levels).flatMap(([name, [correct, asked]]) =>
    Array.from({ length: asked }, (_, i) => ({ levelId: `lvl-${name}`, topicId: `${name}-1`, questionId: `${name}-q${i}`, right: i < correct })),
  );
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
  view.headline, view.subline, view.whereText, view.gapsNote, view.factsLine, view.dateLabel, view.regionLabel ?? "",
  view.workingLevelLabel ?? "", view.startTopicLabel ?? "", view.earlySignNote ?? "", view.reportOnlyNote ?? "",
  ...view.gaps.flatMap((gap) => [gap.title, gap.levelLabel, gap.reason]),
  ...view.levelFacts.flatMap((fact) => [fact.label, fact.badge, fact.text, fact.bar?.caption ?? ""]),
].filter((text) => text !== null);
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
  it.each([2, 3] as const)("uses the usual headline and Where to start at the first Level %i topic", (level) => {
    const topic = ref(String(level), 1);
    const liveLevels = { lower: level, upper: 8 };
    for (const status of ["placed", "early-sign"] as const) {
      const view = v2ReportView(input({ liveLevels, levels: [{ levelId: "lvl-2", levelName: "2" }, ...LEVELS],
        topicTitles: { [topic.topicId]: "Adding whole numbers" },
        result: result(status, { start: topic }) }));
      expect(view.headline).toBe(`Level ${level} looks like the right place for Kai to start.`);
      expect(view.whereText).toContain(`Kai starts at Level ${level} with Adding whole numbers.`);
      expect(view.earlySignNote).toBeNull();
      expect(view.subline).not.toContain("where Kai starts");
    }
  });

  it("uses the approved Clear wording in the fallback report", () => {
    const levels = LEVELS.slice(0, 6);
    const liveLevels = { lower: 3, upper: 8 };
    const withGap = result("clear", {
      levels: [{ levelId: "lvl-8", passed: true, by: "probe" }],
      gapTopics: [{ ...ref("3", 12), source: "hole" }],
    });
    const clear = { levels, liveLevels, result: withGap };
    const current = v2ReportView(input({ ...clear, higherLevelsComing: true }));
    expect(current.headline).toBe("Passed Level 8.");
    expect(current.subline).toBe("Kai passed the highest level checked in this test. Higher levels are coming soon.");
    expect(current.gaps).toMatchObject([{ title: "Equal groups", levelLabel: "Level 3" }]);
    const old = v2ReportView(input(clear));
    expect(old.headline).toBe("Passed Level 8.");
    expect(old.subline).toBe("Kai passed the highest level checked in this test.");
    expect(v2ReportView(input({ levels, liveLevels, result: result("clear") }))).toMatchObject({
      headline: "Math placement", subline: "",
    });
  });

  it.each([
    { grade: 5, start: ref("4", 7), verdict: "behind", line: "Level 4 is below Kai's school grade (Grade 5)." },
    { grade: 4, start: ref("4", 7), verdict: "on", line: "Level 4 matches Kai's school grade (Grade 4)." },
    { grade: 3, start: ref("4", 7), verdict: "ahead", line: "Level 4 is above Kai's school grade (Grade 3)." },
    { grade: 12, start: ref("Calc 1", 2), verdict: "ahead", line: "Calc 1 is above Kai's school grade (Grade 12)." },
  ] as const)("places at the start level and compares it with grade $grade ($verdict)", ({ grade, start, verdict, line }) => {
    const view = v2ReportView(input({ grade, result: result("placed", { start }) }));
    const topic = TITLES[start.topicId];
    const level = start.levelId === "lvl-Calc 1" ? "Calc 1" : "Level 4";
    expect(view.headline).toBe(`${level} looks like the right place for Kai to start.`);
    expect(view.subline).toContain(line);
    expect(view.verdict).toBe(verdict);
    expect(view.workingLevelLabel).toBe(level);
    expect(view.startTopicLabel).toBe(topic);
    expect(view.earlySignNote).toBeNull();
    expectPlain(textsOf(view));
  });

  it("names Calc 2 as a level, never as Level Calc 2", () => {
    const view = v2ReportView(input({
      result: result("placed", { start: ref("Calc 2", 5) }),
      topicTitles: { "Calc 2-5": "Integrating by parts" },
    }));
    expect(view.workingLevelLabel).toBe("Calc 2");
    expect(view.startTopicLabel).toBe("Integrating by parts");
    expect(textsOf(view).join(" ")).not.toContain("Level Calc");
  });

  it("gives an early sign a safe start and says why it will refine, with the test's own question limit", () => {
    const view = v2ReportView(input({ result: result("early-sign"), questionLimit: 40 }));
    expect(view.status).toBe("early-sign");
    expect(view.headline).toBe("Level 4 looks like the right place for Kai to start.");
    expect(view.earlySignNote).toBe("The test reached its 40-question limit before it checked every topic. This starting point is a safe early sign, and it will become clearer as Kai works through the first pages.");
    expect(v2ReportView(input({ result: result("early-sign"), questionLimit: 30 })).earlySignNote).toContain("30-question limit");
    expectPlain(textsOf(view));
  });

  it("shows the top result with no start topic and no gaps", () => {
    const view = v2ReportView(input({ grade: 12, result: result("clear", { levelEvidence: evidence({}, "mastered") }) }));
    expect(view.headline).toBe("Passed Calc 2.");
    expect(view.subline).toBe("Kai passed the highest level checked in this test.");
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

  it.each([null, "Equal groups"])("omits sentences that need a missing topic title (%j)", (gapTitle) => {
    const reportMissing = vi.fn();
    const view = v2ReportView(input({
      topicTitles: gapTitle === null ? {} : { "3-12": gapTitle },
      result: result("placed", { gapTopics: [{ ...ref("3", 12), source: "builds-on", explains: ref("4", 7) }] }),
    }), reportMissing);
    expect(view).toMatchObject({ status: "placed", workingLevelLabel: "Level 4", startTopicLabel: null, whereText: null });
    expect(view.gaps).toEqual(gapTitle ? [{ title: gapTitle, levelLabel: "Level 3", reason: null }] : []);
    if (gapTitle === null) expect(view.gapsNote).toBeNull();
    expect(reportMissing).toHaveBeenCalledTimes(1);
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
      ["Level 6", "Not passed"],
      ["Level 7", "Checked"],
      ["Level 8", "Mastered"],
      ["Level 9", "Started (early sign)"],
      ["Level 10 to Calc 2", "Not tested"],
    ]);
    expect(Object.values(LEVEL_STATE_WORDS).map((w) => w.badge)).toEqual(["Mastered", "Checked", "Not passed", "Started (early sign)", "Skipped", "Spot-checked", "Not tested"]);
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

describe("the overall sentence (P7)", () => {
  it.each([
    { childName: "Kai", start: ref("4", 7), headline: "Level 4 looks like the right place for Kai to start." },
    { childName: "", start: ref("4", 7), headline: "Level 4 looks like the right place for your child to start." },
    { childName: "  ", start: ref("Calc 1", 2), headline: "Calc 1 looks like the right place for your child to start." },
  ])("says '$headline'", ({ childName, start, headline }) => {
    for (const status of ["placed", "early-sign"] as const) {
      const view = v2ReportView(input({ childName, result: result(status, { start }) }));
      expect(view.headline).toBe(headline);
      expect(textsOf(view).join(" ")).not.toMatch(/Start at Level|ready to start at/);
      expectPlain(textsOf(view));
    }
  });

  it("names 'your child' in every line when there is no first name", () => {
    const view = v2ReportView(input({ childName: "", reportOnly: true, result: result("early-sign") }));
    expect(view.subline).toBe("Level 4 is below your child's school grade (Grade 5). Starting here lets your child build up earlier skills first.");
    expect(view.whereText).toMatch(/^Your child starts at Level 4 with Adding fractions\./);
    expect(view.earlySignNote).toContain("as your child works through the first pages");
    expect(view.reportOnlyNote).toContain("your child's current workbook plan");
    expect(v2ReportView(input({ childName: "", result: result("clear") }))).toMatchObject({
      headline: "Passed Calc 2.",
      subline: "Your child passed the highest level checked in this test.",
    });
  });

  it.each([
    { label: "a real name", childName: "Kai" as string | null, name: "Kai" as string | null },
    { label: "a padded name", childName: "  Kai ", name: "Kai" },
    { label: "an empty name", childName: "", name: null },
    { label: "a whitespace-only name", childName: " ", name: null },
    { label: "no name", childName: null, name: null },
  ])("uses one name rule for $label in the header, the title, the headline and every sentence (P7a)", ({ childName, name }) => {
    const who = name ?? "your child";
    const Who = name ?? "Your child";
    for (const status of ["placed", "early-sign", "clear"] as const) {
      const view = v2ReportView(input({ childName, reportOnly: true, result: result(status) }));
      expect(view.childName).toBe(name);
      expect(view.headline).toBe(status === "clear" ? "Passed Calc 2." : `Level 4 looks like the right place for ${who} to start.`);
      expect(view.whereText?.startsWith(`${Who} `)).toBe(true);
      expect(view.reportOnlyNote).toBe(`This check-in is for your records and does not change ${who}'s current workbook plan.`);
      if (status === "early-sign") expect(view.earlySignNote).toContain(`as ${who} works through the first pages`);
      if (status !== "clear") expect(view.subline).toContain(`${who}'s school grade`);
      expectPlain(textsOf(view));
      for (const text of textsOf(view)) expect(text).not.toMatch(/ {2}|for \.| 's\b|^\s|\s$/);
      const html = renderToStaticMarkup(createElement(V2ReportCard, { view }));
      const title = html.match(/<h1 id="rpt-title">(.*?)<\/h1>/)?.[1];
      expect(title && visibleText(title).replace(/\s+/g, " ").trim()).toBe(name ? `Math placement report for ${name}` : "Math placement report");
      if (name) expect(html).toContain(`<div><dt>Child</dt><dd>${name}</dd></div>`);
      else expect(html).not.toContain("<dt>Child</dt>");
      expect(html).not.toMatch(/<dd>\s*<\/dd>|for\s*<\/span>/);
    }
  });

  it("keeps a Clear's own outcome text, with no start level", () => {
    const view = v2ReportView(input({ grade: 12, result: result("clear", { levelEvidence: evidence({}, "mastered") }) }));
    expect(view.headline).toBe("Passed Calc 2.");
    expect(view.headline).not.toMatch(/looks like the right place|Level \d/);
  });

  it("shows the sentence as the heading, before the comparison and the detail rows", () => {
    const html = renderToStaticMarkup(createElement(V2ReportCard, { view: v2ReportView(input()) }));
    const heading = '<h2 id="rpt-level">Level 4 looks like the right place for Kai to start.</h2>';
    expect(html).toContain(heading);
    const at = html.indexOf(heading);
    for (const later of ["rpt-verdict", "Where to start", "Level 4: Adding fractions", "What the test checked"]) expect(html.indexOf(later)).toBeGreaterThan(at);
    expect(visibleText(html)).not.toMatch(/Start at Level|ready to start at/);
  });
});

describe("the level bars (P8, P9)", () => {
  const evidenceOf = { "3": "mastered", "4": "checked", "5": "checked", "6": "not-passed", "7": "not-passed", "8": "not-assessed", "9": "not-finished" } as const;

  it("gives each checked level, in level order, its tag, a bar of N of M and its colour, and no bar where nothing was asked", () => {
    const view = v2ReportView(input({
      result: result("placed", {
        start: ref("6", 1),
        levelEvidence: evidence(evidenceOf),
        // Level 5 was passed by a jump: no answers, so no bar.
        answers: answersIn({ "3": [5, 5], "4": [4, 5], "6": [2, 5], "7": [0, 3], "8": [1, 1], "9": [1, 2] }),
      }),
    }));
    expect(view.levelFacts.map(({ label, badge, bar }) => [label, badge, bar && bar.caption, bar && bar.percent, bar && bar.tone])).toEqual([
      ["Level 3", "Mastered", "5 of 5 correct", 100, "passed"],
      ["Level 4", "Checked", "4 of 5 correct", 80, "passed"],
      ["Level 5", "Checked", null, null, null],
      ["Level 6", "Not passed", "2 of 5 correct", 40, "not-passed"],
      ["Level 7", "Not passed", "0 of 3 correct", 0, "not-passed"],
      ["Level 8", "Spot-checked", "1 of 1 correct", 100, "neutral"],
      ["Level 9", "Started (early sign)", "1 of 2 correct", 50, "neutral"],
      ["Level 10 to Calc 2", "Not tested", null, null, null],
    ]);
    expectPlain(textsOf(view));
  });

  it("renders a full-width decorative bar with its words beside it, and none for a level with no questions", () => {
    const view = v2ReportView(input({ result: result("placed", { levelEvidence: evidence(evidenceOf), answers: answersIn({ "3": [5, 5], "6": [2, 5] }) }) }));
    const html = renderToStaticMarkup(createElement(V2ReportCard, { view }));
    expect(html).toContain('<span class="rpt-v2-bar is-passed" aria-hidden="true"><i style="width:100%"></i></span><p class="rpt-v2-count">5 of 5 correct</p>');
    expect(html).toContain('<span class="rpt-v2-bar is-not-passed" aria-hidden="true"><i style="width:40%"></i></span><p class="rpt-v2-count">2 of 5 correct</p>');
    expect(html.match(/rpt-v2-bar/g)).toHaveLength(2);
    expect(html).toContain('<span class="rpt-chip is-secure">Checked</span>');
  });

  it("fills a bar by N of M, never past M, and never for M = 0", () => {
    fc.assert(fc.property(fc.integer({ min: -5, max: 60 }), fc.integer({ min: -5, max: 60 }), (correct, asked) => {
      const percent = barPercent({ correct, asked });
      if (asked <= 0) {
        expect(percent).toBeNull();
        return;
      }
      expect(percent).toBeGreaterThanOrEqual(0);
      expect(percent).toBeLessThanOrEqual(100);
      if (correct >= 0 && correct <= asked) expect(percent).toBeCloseTo((correct / asked) * 100, 10);
    }));
    expect(barPercent({ correct: 0, asked: 4 })).toBe(0);
    expect(barPercent({ correct: 4, asked: 4 })).toBe(100);
    expect(barPercent({ correct: 0, asked: 0 })).toBeNull();
  });

  it("shows every bar of any stored answers within 0 to 100% and true to its counts", () => {
    const state = fc.constantFrom<LevelEvidenceState>("not-asked", "not-assessed", "checked", "mastered", "not-passed", "not-finished", "not-reached");
    const answer = fc.record({ level: fc.integer({ min: 0, max: LEVELS.length - 1 }), right: fc.boolean() });
    fc.assert(fc.property(fc.array(state, { minLength: LEVELS.length, maxLength: LEVELS.length }), fc.array(answer, { maxLength: 60 }), (states, given) => {
      const levelEvidence = LEVELS.map(({ levelId }, i) => ({ levelId, state: states[i] }));
      const answers = given.map(({ level, right }, i) => ({ levelId: LEVELS[level].levelId, topicId: "x", questionId: `q${i}`, right }));
      for (const fact of v2ReportView(input({ result: result("placed", { levelEvidence, answers }) })).levelFacts) {
        if (!fact.bar) continue;
        const mine = given.filter(({ level }) => LEVELS[level].levelId === `lvl-${fact.label.replace(/^Level /, "")}`);
        expect(fact.bar.percent).toBeGreaterThanOrEqual(0);
        expect(fact.bar.percent).toBeLessThanOrEqual(100);
        expect(fact.bar.asked).toBe(mine.length);
        expect(fact.bar.correct).toBe(mine.filter((a) => a.right).length);
        expect(fact.bar.caption).toBe(`${fact.bar.correct} of ${fact.bar.asked} correct`);
      }
    }));
  });

  const VALID = { levelId: "lvl-3", topicId: "3-1", questionId: "3-q0", right: true };
  it.each([
    ["no answer list", undefined],
    ["a damaged answer list", [{ levelId: "lvl-3" }]],
    ["an answer missing both ids beside a valid one", [VALID, { levelId: "lvl-4", right: true }]],
    ["the same answer twice", [VALID, VALID]],
    ["an unknown level beside a valid answer", [VALID, { ...VALID, questionId: "x-q1", levelId: "wrong" }]],
    ["a right/wrong that is not true or false beside a valid answer", [VALID, { ...VALID, questionId: "4-q1", levelId: "lvl-4", right: "yes" }]],
    ["an entry that is not an object beside a valid answer", [VALID, "lvl-4"]],
  ])("shows a result with %s by its tags only, with no bar for any level and no crash (P9b)", (_, answers) => {
    const old = { ...result("placed", { levelEvidence: evidence(evidenceOf) }), answers } as unknown as PlacementResult;
    const view = v2ReportView(input({ result: old }));
    expect(view.levelFacts.map((f) => f.badge)).toEqual(["Mastered", "Checked", "Checked", "Not passed", "Not passed", "Spot-checked", "Started (early sign)", "Not tested"]);
    expect(view.levelFacts.every((f) => f.bar === null)).toBe(true);
    const html = renderToStaticMarkup(createElement(V2ReportCard, { view }));
    expect(html).not.toMatch(/rpt-v2-bar|correct/);
    expect(html).toContain("Not passed");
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
    [{ province: "other", country: "CA", subdivision: null }, "Canada"],
    // No country and no named province: the country is not known, so no region is named (the report asks for it).
    [{ province: "other", country: null, subdivision: null }, null],
    [{ province: null, country: null, subdivision: null }, null],
    [{ province: "other", country: null, subdivision: "BC" }, null],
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
const levelLabelOf = (levelId: string) => {
  const name = LEVELS[rungOf(levelId)].levelName;
  return name.startsWith("Calc") ? name : `Level ${name}`;
};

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

  // R2: a Clear child never gets a card checkout, in any region, whatever the prices and the other inputs.
  it("never opens checkout for a Clear child", () => {
    fc.assert(fc.property(
      fc.constantFrom("CA", "US", null, "MX"), fc.constantFrom("BC", "ON", "other", null), fc.boolean(), fc.option(fc.double({ min: 1, max: 500, noNaN: true }), { nil: null }),
      (country, province, reportOnly, usd) => {
        expect(v2Purchase({ status: "clear", reportOnly, country, province }, { CAD: 79.99, USD: usd })).toEqual({ kind: "none", reason: "clear" });
      },
    ));
  });

  // UNI-383: with the waitlist setting off, a Level 3 start is sold and a lower one never is.
  it.each(["", "off", "on"])("never sells to a start below Level 3, with the waitlist setting %j", (setting) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", setting);
    const bc = { country: "CA", province: "BC" };
    const of = (status: "placed" | "early-sign", topicId: string) => ({ result: result(status, { start: { levelId: `lvl-${topicId.split("-")[0]}`, topicId } }), rules: { liveLevels: { lower: 2, upper: 8 } }, ladderVersions: [], reportOnly: false });
    for (const status of ["placed", "early-sign"] as const) {
      for (const topicId of ["2-1", "2-7", "2-20", "1-4"]) expect(attemptPurchase(of(status, topicId), bc), topicId).toEqual({ kind: "waitlist" });
      expect(attemptPurchase(of(status, "3-1"), bc).kind).toBe(setting === "on" ? "waitlist" : "purchase");
    }
    expect(attemptPurchase({ ...of("placed", "2-7"), reportOnly: true }, bc).kind).toBe("none");
    expect(opensCardPage(attemptPurchase(of("placed", "2-7"), bc))).toBe(false);
  });

  it.each([8, 10])("offers the waitlist for an eligible Clear at the pinned Level %i ceiling", (top) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    const bc = { country: "CA", province: "BC" };
    const pins = Array.from({ length: top - 2 }, (_, index) => {
      const position = index + 3;
      return { position, levelId: `lvl-${position}`, levelName: String(position), snapshotId: `snapshot-${position}`, snapshotName: "fixture", version: 1, contentHash: "fixture" };
    });
    const ceiling = {
      result: result("clear", { levels: [{ levelId: `lvl-${top}`, passed: true, by: "probe" }], levelEvidence: [] }),
      rules: { liveLevels: { lower: 3, upper: top } }, ladderVersions: pins, reportOnly: false,
    };
    const callOnly = { kind: "none", reason: "clear" };
    expect(attemptPurchase(ceiling, bc)).toEqual({ kind: "waitlist" });
    expect(attemptPurchase({ ...ceiling, reportOnly: true }, bc)).toEqual(callOnly);
    expect(attemptPurchase(ceiling, { country: null, province: "other" })).toEqual(callOnly);
    expect(attemptPurchase({ ...ceiling, ladderVersions: pins.slice(0, -1) }, bc)).toEqual(callOnly);
    expect(attemptPurchase({ ...ceiling, result: result("clear", { levels: [], levelEvidence: [] }) }, bc)).toEqual(callOnly);
    expect(attemptPurchase({
      ...ceiling, rules: { liveLevels: { lower: 3, upper: 6 } }, ladderVersions: pins.slice(0, 4),
      result: result("clear", { levels: [{ levelId: "lvl-6", passed: true, by: "probe" }] }),
    }, bc)).toEqual(callOnly);
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "off");
    expect(attemptPurchase(ceiling, bc)).toEqual(callOnly);
  });

  it.each([9, 10])("offers the waitlist for a Level %i placement", (level) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    expect(attemptPurchase({
      result: result("placed", { start: ref(String(level), 1) }),
      reportOnly: false,
    }, { country: "CA", province: "BC" })).toEqual({ kind: "waitlist" });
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
    const sevens = asked.filter((a) => a.question.levelId === "lvl-7");
    expect(view.levelFacts.find((f) => f.label === "Level 7")).toEqual({
      label: "Level 7", state: "mastered", badge: "Mastered", text: "Passed the checks for this level's key topics.",
      bar: { correct: sevens.filter((a) => a.right).length, asked: sevens.length, percent: (sevens.filter((a) => a.right).length / sevens.length) * 100, tone: "passed", caption: `${sevens.filter((a) => a.right).length} of ${sevens.length} correct` },
    });
    // Every bar matches the answers the run gave in its level.
    for (const fact of view.levelFacts.filter((f) => f.bar)) {
      const mine = asked.filter((a) => levelLabelOf(a.question.levelId) === fact.label);
      expect([fact.bar!.correct, fact.bar!.asked]).toEqual([mine.filter((a) => a.right).length, mine.length]);
    }
    expect(textsOf(view).join(" ")).not.toMatch(/all key topics right|every key topic right/i);
    expectPlain(textsOf(view));
  });

  it("keeps skipped levels visible after a top-level pass", () => {
    const { outcome, asked } = engineRun(5, () => true);
    expect(outcome.status).toBe("clear");
    expect(outcome.levelEvidence.some((e) => e.state === "not-asked")).toBe(true);
    const view = v2ReportView(input({ grade: 5, result: outcome, answeredCount: asked.length }));
    expect(view.headline).toBe("Passed Calc 2.");
    expect(view.subline).toBe("Kai passed the highest level checked in this test.");
    expect(view.levelFacts.some((f) => f.badge === "Skipped")).toBe(true);
    expect(textsOf(view).join(" ")).not.toMatch(/every level was checked|all levels were checked/i);
    expectPlain(textsOf(view));
  });
});

describe("v2ReportDeps", () => {
  const admin = createClient<Database>("https://fixture.invalid", "fixture", { auth: { persistSession: false } });

  it("gives the report a planning store, and none when the page asks for no planning", () => {
    expect(v2ReportDeps(admin, "parent-1", "attempt").planningStore).toBeDefined();
    expect(v2ReportDeps(admin, "parent-1", "attempt", { src: "account" }, { plan: false }).planningStore).toBeUndefined();
  });
});

it("only removes the Higher levels sentence from a saved 3–8 Clear report when Level 2 opens", async () => {
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "3-8");
  vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
  const parentId = "parent-1";
  const child: V2ReportChild = { firstName: "Leah", province: "BC", country: "CA", subdivision: null, postal: "V5K 0A1", timeZone: null };
  const source = memoryBankStore();
  for (const { levelName } of LEVELS.slice(0, 6)) {
    const draft = withOwnPrompts(named(testOnlyDraft(`clear-${levelName}`), levelName), `Clear ${levelName}`);
    for (const topic of draft.topics as Record<string, unknown>[]) delete topic.buildsOn;
    const imported = await importDraft(draft, source);
    if (!imported.ok) throw new Error(imported.problems.join("\n"));
    const frozen = await freezeTestLevel(source, levelIdOf(draft), { frozenBy: "Test admin" });
    if (!frozen.ok) throw new Error(frozen.problems.join("\n"));
  }
  const store = memoryAssessmentV2Store();
  const deps = { store, bankStore: source, now: () => Date.parse("2026-12-04T20:00:00Z"), newSeed: () => 7, newToken: () => "synthetic-clear" };
  const started = await startAnonymousAttempt({ grade: 3, ...deps });
  if (!started.ok) throw new Error(started.message);
  const { attemptId, token } = started;
  const pinned = await readLadder(source, { lower: 3, upper: 8 });
  if (!pinned.ok) throw new Error(pinned.problems.join("\n"));
  let question = started.question;
  for (let answeredCount = 1; ; answeredCount++) {
    const answered = await submitAttemptAnswer({
      ...deps, attemptId, token, questionId: question.question.id, boxes: pinned.answers[question.question.id].boxes, timeMs: 9_000,
    });
    if (!answered.ok) throw new Error(answered.message);
    if (answered.view.status === "completed") {
      expect(answered.view.result.status).toBe("clear");
      break;
    }
    if (answeredCount > 50 || answered.view.status !== "in_progress" || !answered.view.question || answered.view.answeredCount !== answeredCount) {
      throw new Error("Expected the next placement question");
    }
    question = answered.view.question;
  }
  const saved = store.attempts.get(attemptId);
  if (!saved) throw new Error("Expected a completed, saved attempt");
  store.attempts.set(attemptId, { ...saved, parentId, childId: "child-1" });
  const build = async () => {
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: source, childReader: async () => child, parentId,
      attemptId, isLatestResult: async () => true, card: { src: "account" },
      planningStore: {
        state: async () => ({ enrolment: "none", committed: null }),
        readSavedPlan: async () => null, planOnce: async () => { throw new Error("Clear has no workbook start"); },
        liveLevels: async () => [], snapshot: async () => null, interests: async () => [], report: vi.fn(),
      },
    });
    if (loaded.status !== "found" || !loaded.report.card) throw new Error("Expected both saved report views");
    return { ...loaded.report, card: loaded.report.card };
  };

  const before = await build();
  vi.stubEnv("ASSESSMENT_V2_LIVE_LEVELS", "2-8");
  const after = await build();
  const passed = "Leah passed the highest level checked in this test.";
  const coming = "Higher levels are coming soon.";

  expect(before.purchase).toEqual({ kind: "waitlist" });
  expect(before.view.headline).toBe("Passed Level 8.");
  expect(before.view.subline).toBe(`${passed} ${coming}`);
  expect(before.card.placement.clearLine).toBe(`${passed} ${coming}`);
  expect(before.card.emailPlacementDetails).toContain(coming);
  expect(after).toEqual({
    ...before, view: { ...before.view, subline: passed },
    card: {
      ...before.card, placement: { ...before.card.placement, clearLine: passed },
      emailPlacementDetails: before.card.emailPlacementDetails.map((line) => line === coming ? null : line),
    },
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

  async function seeded(over: { status?: "completed" | "in_progress" | "expired"; parentId?: string | null; childId?: string | null; reportOnly?: boolean; outcome?: PlacementStatus; child?: Partial<V2ReportChild>; pinnedQuestions?: boolean } = {}, source = bank) {
    const ladder = await readLadder(source);
    if (!ladder.ok) throw new Error(ladder.problems.join("\n"));
    const store = memoryAssessmentV2Store();
    const id = await store.insertAttempt({
      accessTokenHash: "0".repeat(64), grade: 3, seed: 1, rulesVersion: "v2-test", rules: DEFAULT_PLACEMENT_RULES,
      ladderVersions: [...ladder.versions].reverse(), startedAt: "2026-12-04T19:00:00.000Z", resumeUntil: "2026-12-05T19:00:00.000Z",
    });
    const [low, high = low] = ladder.versions;
    const topicOf = (levelId: string, n: number) => ({ levelId, topicId: `${ladder.versions.find((v) => v.levelId === levelId)!.levelName}-${n}` });
    const outcome = over.outcome ?? "placed";
    const placement: PlacementResult = {
      rulesVersion: "v2-test", status: outcome, start: outcome === "clear" ? null : topicOf(high.levelId, 8), cutStep: null, rootCauseStatus: "checked",
      gapTopics: [{ ...topicOf(low.levelId, 7), source: "builds-on", explains: topicOf(high.levelId, 8) }],
      levelEvidence: [{ levelId: low.levelId, state: "not-assessed" }, { levelId: high.levelId, state: "not-passed" }], topicStates: [], levels: [], answers: [],
    };
    const { topicId } = topicOf(high.levelId, 1);
    const questionIds = Object.entries(ladder.answers)
      .filter(([, key]) => key.levelId === high.levelId && key.topicId === topicId).map(([questionId]) => questionId);
    for (const [position, timeMs] of [[0, 50_000], [1, 70_000]] as const) {
      const questionId = over.pinnedQuestions ? questionIds[position] : `q${position}`;
      if (!questionId) throw new Error("Expected a synthetic pinned question");
      await store.insertAnswer(id, { position, levelId: high.levelId, topicId, questionId, boxes: ["1"], right: true, timeMs, awayCount: 0, awayMs: 0, answeredAt: "2026-12-04T19:10:00.000Z" }, { resumeUntil: "2026-12-05T19:10:00.000Z", now: "2026-12-04T19:10:00.000Z" });
    }
    const flags: AttemptV2Flags = { answerCount: 2, totalTimeMs: 120_000, tooFastCount: 0, tooFastRightCount: 0, tooFastShare: 0, tooFastQuestionIds: [], totalAwayCount: 0, totalAwayMs: 0, awayQuestionIds: [] };
    await store.completeAttempt(id, { completedAt: "2026-12-04T20:00:00.000Z", result: placement, flags }, null);
    const row = store.attempts.get(id)!;
    store.attempts.set(id, { ...row, status: over.status ?? "completed", parentId: over.parentId === undefined ? PARENT : over.parentId, childId: over.childId === undefined ? "child-1" : over.childId, reportOnly: over.reportOnly ?? true });
    const reads: [string, string][] = [];
    const childReader = async (parentId: string, childId: string) => {
      reads.push([parentId, childId]);
      return parentId === PARENT && childId === "child-1" ? { ...CHILD, ...over.child } : null;
    };
    return { store, id, childReader, reads, low, high };
  }

  it.each([
    { level: "6", start: 4, sizes: [3, 7, 7] },
    { level: "6", start: 8, sizes: [4, 4, 5] },
    { level: "7", start: 8, sizes: [4, 4, 5] },
    { level: "9", start: 8, sizes: [4, 4, 5] },
    { level: "10", start: 8, sizes: [4, 4, 5] },
  ])("shows the measured Level $level road from topic $start without a live book", async ({ level, start, sizes }) => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "on");
    const source = memoryBankStore();
    await importAndFreeze(source, withOwnPrompts(levelDraft(`road-${level}`, level, {}), `Road ${level}`));
    const { store, id, childReader, high } = await seeded({ reportOnly: false, pinnedQuestions: true }, source);
    const row = store.attempts.get(id)!;
    store.attempts.set(id, {
      ...row, grade: Number(level),
      result: { ...row.result!, start: { levelId: high.levelId, topicId: `${level}-${start}` }, workingLevel: high.levelId, gapTopics: [] },
    });
    const planningStore: ReportPlanningStore = {
      readSavedPlan: async () => null, savedPlan: async () => null,
      state: async () => ({ enrolment: "none", committed: null }),
      planOnce: async () => { throw new Error("A test-only start must not build a workbook"); },
      liveLevels: async () => [], snapshot: async () => null, interests: async () => [], report: vi.fn(),
    };
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: source, childReader, parentId: PARENT, attemptId: id,
      planningStore, card: { src: "account" },
    });
    if (loaded.status !== "found") throw new Error("Expected an owned report");
    expect(loaded.report.planning?.plan).toBeNull();
    expect(loaded.report.purchase).toEqual({ kind: "waitlist" });
    const { reach, next } = loaded.report.card!;
    expect(reach?.start).toContain(`topic ${start} of 20 in Grade ${level}.`);
    expect(reach?.steps.map(({ size }) => size)).toEqual(sizes);
    expect(reach?.steps.flatMap(({ topics }) => topics.map(({ code }) => code)))
      .toEqual(Array.from({ length: 21 - start }, (_, i) => `${level}-${i + start}`));
    const names = start === 4
      ? ["Adding fractions and mixed numbers", "Order of operations with fractions", "Decimals and fractions together"]
      : reach?.steps.map(({ topics }) => topics[0].title);
    expect(reach?.steps.map(({ name }) => name)).toEqual(names);
    expect(reach?.topicGroups.slice(0, sizes.length)).toEqual(reach?.steps.map(({ name, topics }, index) => ({
      label: `Step ${index + 1}: ${name}`, topics,
    })));
    expect(next.call?.href).toBeTruthy();
  });

  it("offers the waitlist on an earlier report once the child's newest test is below Level 3, and fails when that cannot be read (UNI-383)", async () => {
    vi.stubEnv("REPORT_V2_WORKBOOK_WAITLIST", "");
    const source = memoryBankStore();
    await importAndFreeze(source, withOwnPrompts(levelDraft("since-lower", "6", {}), "Since lower"));
    const { store, id, childReader, high } = await seeded({ reportOnly: false, pinnedQuestions: true }, source);
    const row = store.attempts.get(id)!;
    store.attempts.set(id, { ...row, grade: 6, result: { ...row.result!, start: { levelId: high.levelId, topicId: "6-8" }, workingLevel: high.levelId, gapTopics: [] } });
    const planningStore: ReportPlanningStore = {
      readSavedPlan: async () => null, savedPlan: async () => null,
      state: async () => ({ enrolment: "none", committed: null }),
      planOnce: async () => { throw new Error("No workbook here"); },
      liveLevels: async () => [], snapshot: async () => null, interests: async () => [], report: vi.fn(),
    };
    const load = (placedLower: (childId: string) => Promise<boolean>) => buildV2ReportFromStore({
      attemptStore: store, bankStore: source, childReader, parentId: PARENT, attemptId: id, planningStore, placedLower, card: { src: "account" },
    });
    const asked: string[] = [];
    const before = await load(async (childId) => { asked.push(childId); return false; });
    const after = await load(async () => true);
    if (before.status !== "found" || after.status !== "found") throw new Error("Expected an owned report");
    expect(asked).toEqual(["child-1"]);
    expect(before.report.purchase.kind).toBe("purchase");
    expect(after.report.purchase).toEqual({ kind: "waitlist" });
    await expect(load(async () => { throw new Error("down"); })).rejects.toThrow("down");
  });

  it("shows parent-facing findings and continues a Grade 3 Workbook 1 start at topic 19 up to Grade 4 for a child measured at Level 4", async () => {
    const source = memoryBankStore();
    const three = withOwnPrompts(levelDraft("late-road-three", "3", {}), "Road 3");
    three.topics = (three.topics as Record<string, unknown>[]).map((topic, i) => ({ ...topic, title: grade3Source.topics[i].title }));
    await importAndFreeze(source, three);
    const four = withOwnPrompts(levelDraft("late-road-four", "4", {}), "Road 4");
    four.topics = (four.topics as Record<string, unknown>[]).map((topic, i) => ({ ...topic, title: grade4Source.topics[i].title }));
    await importAndFreeze(source, four);
    const { store, id, childReader, low, high } = await seeded({ reportOnly: false, pinnedQuestions: true }, source);
    const row = store.attempts.get(id)!;
    const topics = grade3Source.topics.map(({ code, title }, i) => ({
      code, title, sheets: [`grade-3-sheet-${i + 1}`],
    }));
    const plan = {
      snapshotHash: "live-grade-three", start: {
        code: "3-19", title: topics[18].title, levelId: low.levelId, levelName: "3", index: 19, total: 20,
      },
      topics: topics.slice(18), region: null, scenario: null,
      books: [{ sheets: [{ sheetId: "grade-3-sheet-19", attempt: 1 }], volume: null }],
    };
    store.attempts.set(id, {
      ...row, grade: 4,
      result: {
        ...row.result!, start: { levelId: low.levelId, topicId: "3-19" }, workingLevel: high.levelId,
        gapTopics: [{ levelId: low.levelId, topicId: "3-19", source: "hole" }],
        topicStates: [
          { levelId: low.levelId, topicId: "3-18", state: "answered", verdict: true, answers: [true] },
          { levelId: low.levelId, topicId: "3-19", state: "answered", verdict: false, answers: [false] },
          { levelId: high.levelId, topicId: "4-13", state: "answered", verdict: true, answers: [true] },
        ],
      },
    });
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: source, childReader, parentId: PARENT, attemptId: id, card: { src: "account" },
      planningStore: {
        readSavedPlan: async () => null,
        state: async () => ({ enrolment: "none", committed: null }),
        planOnce: async () => ({ status: "ready", plan }),
        liveLevels: async () => [{ levelId: low.levelId, levelName: "3", snapshotId: "live", hash: plan.snapshotHash, topics }],
        snapshot: async () => null, interests: async () => [], report: vi.fn(),
      },
    });
    if (loaded.status !== "found") throw new Error("Expected an owned report");
    expect(loaded.report.planning?.plan?.start.code).toBe("3-19");
    expect(loaded.report.planning?.path.stopsAt).toBe("4");
    const { reach, placement, found, full } = loaded.report.card!;
    expect(placement).toMatchObject({ level: "Level 3", subline: "Grade 3 work", goal: "Grade 4" });
    expect(reach?.start).toContain("topic 19 of 20 in Grade 3");
    const road = reach?.steps.flatMap(({ topics }) => topics.map(({ code }) => code));
    expect(road).toEqual(["3-19", "3-20"]);
    expect(reach?.steps.map(({ name }) => name)).toEqual(["Long division: 3 digits ÷ 1 digit", "3 digits ÷ 1 digit, remainders"]);
    const disclosed = reach?.topicGroups.flatMap(({ topics }) => topics) ?? [];
    expect(disclosed).toHaveLength(22);
    expect(disclosed).toContainEqual({ code: "4-16", title: "Improper fractions and mixed numbers" });
    expect(reach?.continuation).toContainEqual(expect.objectContaining({ grade: "Grade 4", relation: "school" }));
    const sourceTitles = [...grade3Source.topics, ...grade4Source.topics].map(({ title }) => title);
    for (const { title } of disclosed) expect(sourceTitles).not.toContain(title);
    expect(found.strong.map(({ title }) => title)).toEqual(["2 digits ÷ 1 digit, remainders"]);
    expect(found.work.map(({ title }) => title)).toEqual(["Long division: 3 digits ÷ 1 digit"]);
    expect(found.cause).toContain("long division: 3 digits ÷ 1 digit");
    expect(full.laterGroups.flatMap(({ rows }) => rows.map(({ title }) => title))).toContain("Dividing by any 2-digit number");
  });

  it("names the later grades the test knows when only the start grade has a live workbook, and changes nothing else", async () => {
    const source = memoryBankStore();
    const three = withOwnPrompts(levelDraft("later-grade-three", "3", {}), "Road 3");
    three.topics = (three.topics as Record<string, unknown>[]).map((topic, i) => ({ ...topic, title: grade3Source.topics[i].title }));
    await importAndFreeze(source, three);
    const four = withOwnPrompts(levelDraft("later-grade-four", "4", {}), "Road 4");
    four.topics = (four.topics as Record<string, unknown>[]).map((topic, i) => ({ ...topic, title: grade4Source.topics[i].title }));
    await importAndFreeze(source, four);
    const { store, id, childReader, low } = await seeded({ reportOnly: false, pinnedQuestions: true }, source);
    const row = store.attempts.get(id)!;
    const topics = grade3Source.topics.map(({ code, title }, i) => ({
      code, title, sheets: [`grade-3-sheet-${i + 1}`],
    }));
    const plan = {
      snapshotHash: "live-grade-three", start: {
        code: "3-19", title: topics[18].title, levelId: low.levelId, levelName: "3", index: 19, total: 20,
      },
      topics: topics.slice(18), region: null, scenario: null,
      books: [{ sheets: [{ sheetId: "grade-3-sheet-19", attempt: 1 }], volume: null }],
    };
    store.attempts.set(id, {
      ...row, grade: 3,
      result: {
        ...row.result!, start: { levelId: low.levelId, topicId: "3-19" }, workingLevel: low.levelId,
        gapTopics: [{ levelId: low.levelId, topicId: "3-19", source: "hole" }],
        topicStates: [
          { levelId: low.levelId, topicId: "3-18", state: "answered", verdict: true, answers: [true] },
          { levelId: low.levelId, topicId: "3-19", state: "answered", verdict: false, answers: [false] },
        ],
      },
    });
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: source, childReader, parentId: PARENT, attemptId: id, card: { src: "account" },
      planningStore: {
        readSavedPlan: async () => null,
        state: async () => ({ enrolment: "none", committed: null }),
        planOnce: async () => ({ status: "ready", plan }),
        liveLevels: async () => [{ levelId: low.levelId, levelName: "3", snapshotId: "live", hash: plan.snapshotHash, topics }],
        snapshot: async () => null, interests: async () => [], report: vi.fn(),
      },
    });
    if (loaded.status !== "found") throw new Error("Expected an owned report");
    expect(loaded.report.planning?.plan?.start.code).toBe("3-19");
    const { card, planning, purchase } = loaded.report;
    // The live workbooks stop at Grade 4. The road still draws it, from the levels this test pinned.
    expect(planning?.path).toMatchObject({ stopsAt: "4", afterGoal: [] });
    expect(card?.reach?.continuation).toEqual([
      { grade: "Grade 4", levelName: "4", relation: "ahead", size: 20, fromTest: true, annotation: "Ahead of school grade" },
    ]);
    expect(card?.reach?.heading).toContain("2 topics");
    expect(card?.reach?.topicGroups.flatMap(({ topics }) => topics.map(({ code }) => code))).toEqual(["3-19", "3-20"]);
    expect(card?.reach?.nextLevel).toBe("Then on to the next level");
    expect(purchase.kind).toBe("purchase");
  });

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
    expect(view.headline).toBe("Level 3 looks like the right place for Leah to start.");
    expect(view.startTopicLabel).toBe("2 digits × 1 digit: up to ×7");
    expect(view.gaps).toEqual([{ title: titleOf("2-7"), levelLabel: "Level 2", reason: "An earlier skill that helps with 2 digits × 1 digit: up to ×7." }]);
    expect(view.levelFacts.map((f) => f.label)).toEqual(["Level 2", "Level 3"]);
    expect(view.factsLine).toBe("2 questions answered · about 2 min");
    expect(view.reportOnlyNote).not.toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/tooFast|away/i);
  });

  it("separates the bounded floor from a retained start on the signed-in fallback", async () => {
    const { store, id, childReader, low, high } = await seeded({ reportOnly: false, pinnedQuestions: true });
    const row = store.attempts.get(id);
    if (!row?.result) throw new Error("Expected a synthetic placement");
    store.attempts.set(id, {
      ...row,
      rules: { ...row.rules, liveLevels: { lower: 3, upper: 8 } },
      ladderVersions: [high],
      result: { ...row.result, start: { levelId: high.levelId, topicId: "3-1" }, workingLevel: high.levelId, gapTopics: [] },
    });
    const topic = { code: "2-3", title: "Earlier workbook topic" };
    const plan = {
      snapshotHash: "retained-snapshot", start: { ...topic, levelId: low.levelId, levelName: "2", index: 3, total: 20 },
      topics: [topic, { code: "2-4", title: "Next workbook topic" }], region: null, scenario: null,
      books: [{ sheets: [{ sheetId: "retained-first-sheet", attempt: 1 }], volume: null }],
    };
    const planningStore: ReportPlanningStore = {
      state: async () => ({ enrolment: "none", committed: { levelId: low.levelId, sheetId: "retained-first-sheet", fromAttempt: false } }),
      readSavedPlan: async () => plan,
      planOnce: async () => { throw new Error("A retained start must not claim a plan"); }, liveLevels: async () => [],
      snapshot: async () => { throw new Error("The saved plan needs no rebuild"); }, interests: async () => [], report: vi.fn(),
    };
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id, planningStore,
    });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    const text = visibleText(renderToStaticMarkup(createElement(V2ReportCard, { view: loaded.report.view })));
    expect(text).toContain("The test recommends Level 3, Topic 1, the first available topic.");
    expect(text).toContain("Workbook 1 still starts with earlier workbook topic.");
    expect(text).not.toContain("Leah starts at Level 3");
    expect(loaded.report.planning?.plan).toEqual(plan);
    expect(loaded.report.card).toBeUndefined();

    const redesigned = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id,
      planningStore, card: { src: "account" },
    });
    if (redesigned.status !== "found") throw new Error("Expected a retained-start report");
    const { reach } = redesigned.report.card!;
    expect(reach?.start).toBe("Workbook 1 still starts with earlier workbook topic.");
    const roadTopics = reach?.steps.flatMap(({ topics }) => topics.map(({ code }) => code));
    expect(roadTopics?.slice(0, 3)).toEqual(["2-3", "2-4", "3-1"]);
    expect(redesigned.report.planning?.plan).toEqual(plan);

    store.attempts.set(id, { ...store.attempts.get(id)!, reportOnly: true });
    const planOnce = vi.fn(planningStore.planOnce);
    const liveLevels = async () => [{
      levelId: low.levelId, levelName: "2", snapshotId: "retained", hash: "retained-snapshot",
      topics: [{ ...topic, sheets: ["retained-first-sheet"] }],
    }];
    const readOnly = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id,
      planningStore: { ...planningStore, planOnce, liveLevels, readSavedPlan: async () => null }, card: { src: "account" },
    });
    expect(readOnly).toMatchObject({
      status: "found", report: {
        planning: { plan: null, workbook1: { code: "2-3", stillStarts: true } },
        view: {
          headline: "The test recommends Level 3, Topic 1, the first available topic.",
          whereText: "Workbook 1 still starts with earlier workbook topic.",
        },
        card: {
          reach: { steps: expect.arrayContaining([expect.objectContaining({ name: topic.title, grade: "Grade 2" })]) },
          next: { plan: null },
        },
      },
    });
    expect(planOnce).not.toHaveBeenCalled();

    const summary = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id,
    });
    if (summary.status !== "found") throw new Error("Expected an owned summary");
    expect(summary.report.planning).toBeUndefined();
    expect(summary.report.view.headline).toBe("Level 3 looks like the right place for Leah to start.");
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

  it("loads the redesigned card for a test family's check-in with a v2 book", async () => {
    const { store, id, childReader } = await seeded({ child: { firstName: "Sam" }, pinnedQuestions: true, reportOnly: false });
    const row = store.attempts.get(id);
    if (!row?.result?.start) throw new Error("Expected a synthetic placement");
    store.attempts.set(id, { ...row, result: { ...row.result, workingLevel: row.result.start.levelId } });
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id, card: { src: "account" },
      planningStore: {
        readSavedPlan: async () => null,
        state: async () => ({ enrolment: "v2-book", committed: null }),
        planOnce: async () => { throw new Error("An enrolled child must never get a new plan"); },
        liveLevels: async () => [], snapshot: async () => null, interests: async () => [], report: () => {},
      },
    });
    expect(loaded).toMatchObject({
      status: "found", report: { purchase: { kind: "none", reason: "report-only" }, card: {
        placement: { level: "Level 3", goal: "Grade 4" },
        next: { plan: null, call: null, dashboard: { href: "/account?child=child-1" } },
        reach: null, included: null,
      } },
    });
  });

  it.each([false, true])("keeps measured Grade 3 results without a supported plan (planning error: %s)", async (failed) => {
    const { store, id, high, childReader } = await seeded({ child: { firstName: "Sam" }, pinnedQuestions: true, reportOnly: false });
    const row = store.attempts.get(id)!;
    const result = row.result!;
    store.attempts.set(id, {
      ...row, grade: 5, rules: { ...row.rules, liveLevels: { lower: 3, upper: 6 } },
      result: { ...result, start: { levelId: high.levelId, topicId: "3-1" }, workingLevel: high.levelId, gapTopics: [],
        topicStates: [{ levelId: high.levelId, topicId: "3-1", state: "passed-test-questions", verdict: true, answers: [true, true] }] },
    });
    const problems: string[] = [];
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id, card: { src: "account" },
      planningStore: {
        readSavedPlan: async () => null,
        state: async () => {
          if (failed) throw new Error("planning is down");
          return { enrolment: "none", committed: null };
        },
        planOnce: async () => ({ status: "failed" }), liveLevels: async () => [], snapshot: async () => null, interests: async () => [],
        report: (problem) => { problems.push(problem); },
      },
    });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.card).toMatchObject({
      placement: { level: "Level 3", subline: "Grade 3 work",
        goal: "Grade 5", timing: "At their own pace" },
      reach: failed ? null : { steps: expect.arrayContaining([expect.objectContaining({ grade: "Grade 3" })]) },
      next: { plan: null, call: null, dashboard: null },
      full: { groups: [{ rows: [{ questions: [expect.objectContaining({ right: true }), expect.objectContaining({ right: true })] }] }] },
    });
    expect(problems.includes("report_plan_failed")).toBe(failed);
  });

  // UNI-346: whether the region is known does not depend on the result: a Clear child and a check-in with no region still
  // get the region form, though their purchase step is "clear" or "report-only".
  it.each([
    [{ country: null, province: null }, false], [{ country: null, province: "other" }, false],
    [{ country: null, province: "ON" }, true], [{ country: "CA", province: "other" }, true], [{ country: "US", province: "other" }, true],
  ] as const)("knows the region of child %j (%s) apart from the result", async (region, known) => {
    for (const [outcome, reportOnly] of [["clear", false], ["placed", true]] as const) {
      const { store, id, childReader } = await seeded({ reportOnly, outcome, child: { ...region, subdivision: null } });
      const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
      if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
      expect(loaded.report.purchase).toEqual({ kind: "none", reason: reportOnly ? "report-only" : "clear" });
      expect(loaded.report.regionKnown).toBe(known);
    }
  });

  it("gives a check-in for a child who has a v2 book no purchase step", async () => {
    const { store, id, childReader } = await seeded({ reportOnly: true });
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.purchase).toEqual({ kind: "none", reason: "report-only" });
  });

  it("keeps a saved Workbook 1 plan while asking for the child's unknown region", async () => {
    const { store, id, childReader, high } = await seeded({ reportOnly: false, child: { country: null, province: "other" } });
    const topic = { code: "3-8", title: "Test start topic" };
    const plan = {
      snapshotHash: "test-snapshot", start: { ...topic, levelId: high.levelId, levelName: high.levelName, index: 8, total: 20 },
      topics: [topic], region: null, scenario: null, books: [{ sheets: [{ sheetId: "test-sheet", attempt: 1 }], volume: null }],
    };
    const planningStore: ReportPlanningStore = {
      readSavedPlan: async () => null,
      async state() { return { enrolment: "none", committed: null }; },
      async planOnce() { return { status: "ready", plan }; },
      async liveLevels() { return []; },
      async snapshot() { throw new Error("A saved plan needs no snapshot rebuild"); },
      async interests() { return []; },
      report: vi.fn(),
    };
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id, planningStore });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.regionKnown).toBe(false);
    expect(loaded.report.view.regionLabel).toBeNull();
    expect(loaded.report.purchase).toEqual({ kind: "none", reason: "no-region" });
    expect(loaded.report.planning?.plan).toEqual(plan);
  });

  it("builds the main report for an unknown region only when the page asks for it, and offers no plan", async () => {
    const { store, id, childReader } = await seeded({ reportOnly: false, pinnedQuestions: true, child: { country: null, province: "other" } });
    const load = async (card: { src: "account"; anyRegion?: boolean }) => {
      const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id, card });
      if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
      return loaded.report;
    };
    expect((await load({ src: "account" })).card).toBeUndefined();
    const report = await load({ src: "account", anyRegion: true });
    expect(report.regionKnown).toBe(false);
    expect(report.purchase).toEqual({ kind: "none", reason: "no-region" });
    expect(report.card?.schoolGrade).toMatch(/^School grade: Grade.\d$/);
    expect(report.card?.next.plan).toBeNull();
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

  it.each([
    { firstName: "Leah", name: "Leah", title: "Level 3 looks like the right place for Leah to start." },
    { firstName: null, name: null, title: "Level 3 looks like the right place for your child to start." },
  ])("loads the report whatever the child's name ($firstName), with one name in every line (P7a)", async ({ firstName, name, title }) => {
    const { store, id, childReader } = await seeded({ child: { ...CHILD, firstName } });
    const loaded = await buildV2ReportFromStore({ attemptStore: store, bankStore: bank, childReader, parentId: PARENT, attemptId: id });
    if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
    expect(loaded.report.view.childName).toBe(name);
    expect(loaded.report.view.headline).toBe(title);
    expect(loaded.report.view.reportOnlyNote).toContain(`${name ?? "your child"}'s current workbook plan`);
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

  it.each([true, false])("keeps the existing report readable when findings are unavailable or the region is unknown (known region: %s)", async (regionKnown) => {
    const { store, id, childReader, low, high } = await seeded({
      reportOnly: false, child: { firstName: "Sam", ...(regionKnown ? {} : { country: null, province: "other" }) },
    });
    const row = store.attempts.get(id);
    if (!row?.result) throw new Error("Expected a completed test");
    store.attempts.set(id, { ...row, result: {
      ...row.result, workingLevel: high.levelId, gapTopics: [],
      topicStates: [{ levelId: low.levelId, topicId: "2-7", state: "answered", verdict: null, answers: [true] }],
    } });
    const readTopicTitles = vi.fn(async (ids: readonly string[]) => {
      if (ids.includes(low.snapshotId)) throw new Error("Missing findings snapshot");
      return { "3-8": "Reading fractions" };
    });
    const loaded = await buildV2ReportFromStore({
      attemptStore: store, bankStore: bank, readTopicTitles, childReader, parentId: PARENT, attemptId: id, card: { src: "account" },
      planningStore: {
        readSavedPlan: async () => null,
        state: async () => ({ enrolment: "none", committed: null }),
        planOnce: async () => ({ status: "busy" }),
        liveLevels: async () => [],
        snapshot: async () => null,
        interests: async () => [],
        report: () => {},
      },
    });
    expect(readTopicTitles.mock.calls).toEqual(regionKnown ? [[[high.snapshotId]], [[low.snapshotId]]] : [[[high.snapshotId]]]);
    expect(loaded).toMatchObject({ status: "found", report: { regionKnown, view: { childName: "Sam", startTopicLabel: "Reading fractions" } } });
    if (loaded.status === "found") expect(loaded.report.card).toBeUndefined();
  });

  it("fails honestly, never with titles quietly missing, when a pinned snapshot cannot be read", async () => {
    const { store, id, childReader } = await seeded();
    await expect(buildV2ReportFromStore({ attemptStore: store, bankStore: memoryBankStore(), childReader, parentId: PARENT, attemptId: id })).rejects.toThrow(/pinned snapshot/);
  });

  describe("RC-18: the read-only preview before any account (buildV2TokenReport)", () => {
    const child = { province: "other", country: "US", subdivision: "WA" };
    const now = () => Date.parse("2026-12-05T19:00:00Z");
    async function unclaimed(over: Parameters<typeof seeded>[0] = {}) {
      const seed = await seeded({ parentId: null, childId: null, reportOnly: false, ...over });
      const token = generateAttemptToken();
      seed.store.attempts.set(seed.id, { ...seed.store.attempts.get(seed.id)!, accessTokenHash: hashAttemptToken(token) });
      return { ...seed, token };
    }

    it("gives a completed unsaved test's nameless input, which the device names, with no flags", async () => {
      const { store, id, token } = await unclaimed();
      const loaded = await buildV2TokenReport({ attemptStore: store, bankStore: bank, child, now, attemptId: id, token });
      if (loaded.status !== "found") throw new Error(`expected a report, got ${loaded.status}`);
      expect(loaded.input).not.toHaveProperty("childName");
      expect(JSON.stringify(loaded.input)).not.toMatch(/tooFast|awayCount|totalAwayMs|flags|priya@family.ca/);
      expect(v2ReportView(loaded.input)).toMatchObject({ attemptId: id, childName: null, regionLabel: "Washington", reportOnlyNote: null });
      const named = v2ReportView({ ...loaded.input, childName: " Maya " });
      expect(named.childName).toBe("Maya");
      expect(named.headline).toContain("Maya");
    });

    it("distinguishes saved, expired, and inaccessible attempts", async () => {
      const base = await unclaimed();
      const load = (over: Partial<Parameters<typeof buildV2TokenReport>[0]> = {}) =>
        buildV2TokenReport({ attemptStore: base.store, bankStore: bank, child, now, attemptId: base.id, token: base.token, ...over });
      expect(await load({ token: generateAttemptToken() })).toEqual({ status: "not_found" });
      expect(await load({ token: null })).toEqual({ status: "not_found" });
      expect(await load({ now: () => Date.parse("2026-12-11T19:00:00Z") })).toEqual({ status: "not_found" });
      const row = base.store.attempts.get(base.id)!;
      base.store.attempts.set(base.id, { ...row, status: "in_progress" });
      expect(await load()).toEqual({ status: "not_found" });
      base.store.attempts.set(base.id, { ...row, parentId: PARENT, childId: "child-1" });
      expect(await load()).toEqual({ status: "saved" });
      expect(base.reads).toEqual([]);
    });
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
      { snapshot_id: "s1", code: "3-8", title: "Multiplication 3" }, { snapshot_id: "s1", code: "3-9", title: null }, { snapshot_id: "s2", code: "2-7", title: "Arrays" },
    ]), urls);
    expect(await read(["s1", "s2"])).toEqual({ "3-8": "2 digits × 1 digit: up to ×7", "2-7": "Arrays" });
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

describe("supabaseV2ChildReader", () => {
  /** A secret-key client: the children read gets `child` (an empty list for none), the parents read one family row. */
  const clientWith = (child: Record<string, unknown> | null) => createClient<import("@/lib/database").Database>("https://fixture.invalid", "synthetic-key", {
    auth: { persistSession: false },
    global: { fetch: async (url) => Response.json(String(url).includes("/children") ? (child ? [child] : []) : [{ postal: "V5K 0A1", time_zone: null }]) },
  });
  const row = (first_name: unknown) => ({ first_name, province: "BC", country: "CA", subdivision: null });

  it.each([
    ["a real name", "Kai", "Kai"],
    ["a padded name", " Kai ", "Kai"],
    ["an empty name", "", null],
    ["a whitespace-only name", " ", null],
    ["no name", null, null],
  ])("reads the child with %s, with the name trimmed or absent, never refused (P7a)", async (_, stored, firstName) => {
    const child = await supabaseV2ChildReader(clientWith(row(stored)))("parent-1", "child-1");
    expect(child).toEqual({ firstName, province: "BC", country: "CA", subdivision: null, postal: "V5K 0A1", timeZone: null });
  });

  it("finds no child when this parent has none with that id", async () => {
    expect(await supabaseV2ChildReader(clientWith(null))("parent-1", "child-9")).toBeNull();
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
