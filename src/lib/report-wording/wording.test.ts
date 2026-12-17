import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  COPY_RULES, EMAIL_ORDER, EMAIL_STATES, KNOWN_MISTAKES, REPORT_STATES, SLOT_TYPES, UNKNOWN_KEY, WORDING, WORDING_KEYS, copyRuleProblems, emailActions, factRowName, fillWording,
  fixedWording, gradeNumber, isProductionRuntime, isSeamPlaceholder, knownMistake, readTopicNames, slotsOfText, stateLabel, topicNames, wordingFor,
  type EmailFacts, type FillArgs, type FillOptions, type ReportState, type SlotsOf, type TextMissingEvent, type TopicName, type WordingKey,
} from "@/lib/report-wording";

const TEST_DATA = { testData: true };
const LIVE = { testData: false };
const titles = { "6-4": "Adding three fractions", "5-9": "Adding fractions with different denominators", "7-2": "BEDMAS with negatives" };
const names = topicNames(titles, LIVE);
const topic = (code: string): TopicName => {
  const name = names.name(code);
  if (!name) throw new Error(`no name for ${code}`);
  return name;
};

/** The fill with any key and any slots, for the table-wide checks and for keys the table does not have: the typed
 * `fillWording` refuses both at compile time. */
const fillAny = fillWording as unknown as (key: string, slots: unknown, options?: FillOptions) => string | null;

const FACTS: readonly EmailFacts[] = [
  { retakeAvailable: true, v2Book: true }, { retakeAvailable: true, v2Book: false },
  { retakeAvailable: false, v2Book: true }, { retakeAvailable: false, v2Book: false },
];
const ALL_FACTS: EmailFacts = { retakeAvailable: true, v2Book: true };

function collect() {
  const events: TextMissingEvent[] = [];
  return { events, onMissing: (event: TextMissingEvent) => events.push(event) };
}

describe("the wording table", () => {
  it("keeps every copy rule in every sentence", () => {
    for (const key of WORDING_KEYS) expect([key, copyRuleProblems(WORDING[key].text)]).toEqual([key, []]);
  });

  it("uses only slots that have a type", () => {
    for (const key of WORDING_KEYS) {
      for (const slot of slotsOfText(WORDING[key].text)) expect([key, Object.hasOwn(SLOT_TYPES, slot)]).toEqual([key, true]);
    }
  });

  it("has only two dated lines: the test date and the copyright year", () => {
    const dated = WORDING_KEYS.filter((key) => slotsOfText(WORDING[key].text).some((slot) => ["date", "year"].includes(SLOT_TYPES[slot as keyof typeof SLOT_TYPES].type)));
    expect(dated).toEqual(["header.resultsFrom", "footer.line"]);
  });

  it("names Maya as the AI Teaching Assistant", () => {
    expect(WORDING["included.maya"].text).toBe("Maya, the AI Teaching Assistant");
    expect(copyRuleProblems("Maya talks Sam through it.")).toContain("maya-named");
  });

  it("returns fixed strings as written", () => {
    expect(fixedWording("found.emptyWork")).toBe("Nothing the test checked needs work.");
  });
});

describe("the copy rules", () => {
  it.each([
    ["no-percent", "Sam got 75% right."],
    ["no-percent", "Find 25 per cent of a number"],
    ["no-dates", "In about 3 months, by March."],
    ["no-dates", "Ready by 2027."],
    ["no-dates", "Ready by Dec. 5"],
    ["no-dates", "Ready by Dec 5"],
    ["no-dates", "Ready by Sept 12"],
    ["no-dates", "Ready by 5 Dec"],
    ["no-dates", "Ready by the 5th of December"],
    ["no-dates", "Ready by May 5"],
    ["no-dates", "Practise the may 5 review"],
    ["no-dates", "Ready by june 5th"],
    ["no-short-dates", "Review by 12/05"],
    ["no-short-dates", "Due 5/12"],
    ["no-dates", "Ready by 12/5/2026"],
    ["no-dates", "Ready by 5.12.26"],
    ["no-dates", "Ready on 2026-12-05"],
    ["no-dates", "Ready on Friday"],
    ["no-dates", "Ready tomorrow"],
    ["strong-not-mastered", "Sam mastered adding three fractions."],
    ["no-should-know", "Sam should already know these."],
    ["no-because", "Sam is behind because of fractions."],
    ["names", "Pagewise report"],
    ["names", "Maya, the AI tutor"],
    ["maya-named", "Maya talks Sam through it."],
  ])("%s catches %s", (id, text) => {
    expect(copyRuleProblems(text)).toContain(id);
    expect(COPY_RULES.map((rule) => rule.id)).toContain(id);
  });

  it.each(["3 of 4 right. This result may be lower.", "It may take 3 months.", "Grade 12 · 7 topics", "Multiplying by 8 and by 9", "Secondary 3, Quebec", "Steps 1 to 3, up to the goal"])(
    "lets %s through",
    (text) => { expect(copyRuleProblems(text)).toEqual([]); },
  );
});

// The sentences each state must be able to show, and must never show, written from the spec ("Which sections each
// state shows", the section text and "Email"), not from the table. Alternatives (months or own pace) are both listed.
const has = (state: ReportState) => state.start === "hasPlan";
/** The level line of a grade fit: ahead has three alternatives (one grade, k grades, a Calc level). */
const comparisonLines = (state: ReportState): WordingKey[] =>
  state.fit === "behind" ? ["where.behind"] : state.fit === "at" ? ["where.at"] : state.fit === "ahead" ? ["where.ahead", "where.aheadMore", "where.aheadCalc"] : [];
const COMPARISONS: readonly WordingKey[] = ["where.behind", "where.at", "where.ahead", "where.aheadMore", "where.aheadCalc"];
const PLACEMENT_SUBLINES: readonly WordingKey[] = ["where.startWork", "where.startCalc"];
const placementSublines = (state: ReportState): WordingKey[] =>
  state.fit === "ahead" ? ["where.startWork", "where.startCalc"] : ["where.startWork"];
const starting = (state: ReportState) => state.status !== "clear" && state.rush !== "rushed" && !has(state);

function pageRequired(state: ReportState): WordingKey[] {
  const keys: WordingKey[] = ["header.title", "header.schoolGrade", "header.resultsFrom", "footer.line"];
  if (state.rush === "rushed") return [...keys, "rushed.title", "rushed.body", "rushed.retake", "rushed.seeAnyway"];
  keys.push("header.print", "where.title", "found.title", "found.strong", "found.work", "found.right", "found.emptyWork", "found.causeOne",
    "full.title", "full.lead", "full.open", "full.adapts", "next.band");
  if (state.status === "clear") {
    keys.push("where.label", "where.clearLevel", "where.clearLine");
    // A Level 8 Clear reads like any other report: a goal, the usual next step and call line, and what's included.
    if (state.clearWaitlist) {
      keys.push("where.goalLabel", "where.goal", "where.goalTimingPace", "next.head", "next.start", "next.waitlistJoined", "next.waitlistAvailability",
        "next.callAsk", "next.callLink", "included.title", "included.workbooks", "included.marking", "included.maya", "included.dashboard");
    } else keys.push("next.clearHead", "next.clearButton");
    if (has(state)) keys.push("next.dashboard");
    return keys;
  }
  const fit = state.fit;
  keys.push("where.startLabel", "where.level", "where.goalLabel", "where.goal", "where.goalTimingPace", ...placementSublines(state), "found.causeChecked", "found.causeNotChecked");
  // The goal-road projection is hidden when the child already has a plan.
  if (!has(state)) keys.push("where.goalTimingMonths", "reach.goalMonths", "reach.goalPace");
  if (!has(state) && fit === "behind") keys.push("reach.goalCatchUpMonths", "reach.goalCatchUpPace");
  // Section 3, the road, is hidden when the child already has a plan (spec v18.1).
  if (!has(state)) keys.push("reach.title", "reach.head", fit === "behind" ? "reach.thenBehind" : "reach.then", "reach.steps", "reach.startsHere", "reach.goal", "reach.stepMeta", "reach.seeEvery");
  if (state.rush === "seenAnyway") keys.push("where.caution");
  if (state.start === "new") keys.push("reach.workbookStart");
  if (state.start === "written") keys.push("reach.workbookStill");
  if (has(state)) keys.push("next.dashboard");
  else {
    keys.push("found.causeWorkbookOne", "next.head", "next.start", "next.callAsk", "next.callLink", "included.title", "included.workbooks", "included.marking", "included.maya", "included.dashboard");
    if (state.status === "early") keys.push("where.early");
  }
  return keys;
}

function pageForbidden(state: ReportState): WordingKey[] {
  const keys: WordingKey[] = [];
  const of = (prefix: string) => WORDING_KEYS.filter((k) => k.startsWith(prefix));
  if (state.rush === "rushed") keys.push(...of("where."), ...of("found."), ...of("reach."), ...of("next."), ...of("included."), ...of("full."));
  else keys.push(...of("rushed."));
  if (state.rush !== "seenAnyway") keys.push("where.caution", "where.retakeLink");
  if (state.status === "clear") keys.push(...of("reach."), "where.startLabel", "where.level", "where.early", "found.causeChecked", "found.causeWorkbookOne");
  else keys.push("where.label", "where.clearLevel", "where.clearLine", "next.clearHead", "next.clearButton");
  if (state.clearWaitlist) keys.push("next.clearHead");
  else if (!starting(state)) {
    keys.push(...of("included."), "next.head", "next.start", "next.waitlistJoined", "next.waitlistAvailability", "next.callAsk", "next.callLink",
      "reach.workbookStart", "reach.workbookStill", "where.early", "found.causeWorkbookOne", "found.causeWorkbookTwo");
    if (state.status === "clear") keys.push("where.goal", "where.goalTimingPace");
  }
  if (state.start !== "new") keys.push("reach.workbookStart", "reach.workbookBelow");
  if (state.start !== "written") keys.push("reach.workbookStill");
  if (!has(state)) keys.push("next.dashboard");
  else keys.push(...of("reach."));
  if (state.status !== "early") keys.push("where.early");
  if (state.fit !== "behind") keys.push("reach.thenBehind", "reach.goalCatchUpMonths", "reach.goalCatchUpPace");
  keys.push(...COMPARISONS);
  return keys;
}

function emailRequired(state: ReportState): WordingKey[] {
  const keys: WordingKey[] = ["email.greeting", "email.greetingNoName", "email.reason"];
  if (state.rush === "rushed") return [...keys, "email.subjectRushed", "rushed.body", "rushed.bodyNoRetake", "rushed.retake", "email.buttonPlain"];
  keys.push("email.subject");
  if (state.status === "clear") return [...keys, "where.clearLevel", "where.clearLine", "next.clearButton", "email.button", ...(has(state) ? ["email.dashboard" as const] : [])];
  keys.push("email.headline", ...comparisonLines(state), "email.strength", "found.causeOne", "found.causeChecked", "found.causeNotChecked");
  keys.push(has(state) ? "email.buttonPlain" : "email.button");
  if (state.start === "new") keys.push("reach.workbookStart");
  if (state.start === "written") keys.push("reach.workbookStill");
  if (!has(state)) keys.push("email.callLine", ...(state.status === "early" ? ["where.early" as const] : []));
  return keys;
}

function emailForbidden(state: ReportState): WordingKey[] {
  // The page's call strings and its dashboard button are page-only: the email has its own call line and buttons.
  const keys: WordingKey[] = ["header.print", "next.start", "found.wrote", "full.title", "included.title", "next.callAsk", "next.callLink", "next.clearHead", "next.dashboard"];
  if (state.rush === "rushed") keys.push("email.subject", "email.headline", "email.button", "reach.workbookStart", "email.callLine");
  else keys.push("email.subjectRushed", "rushed.body", "rushed.bodyNoRetake");
  if (has(state)) keys.push("reach.workbookStart", "reach.workbookStill", "email.callLine", "where.early");
  if (has(state) && state.status !== "clear") keys.push("email.button", "email.dashboard");
  if (state.status === "clear") keys.push("email.headline", "reach.workbookStart", "email.callLine", "email.buttonPlain");
  if (state.status !== "clear" || !has(state)) keys.push("email.dashboard");
  return keys;
}

describe("the sentences of each state", () => {
  it("covers every combination of status, grade, rushed and start", () => {
    expect(REPORT_STATES).toHaveLength(2 * 3 * 3 * 3 + 4);
    expect(EMAIL_STATES.every((s) => s.rush !== "seenAnyway")).toBe(true);
    expect(stateLabel({ status: "early", fit: "behind", rush: "seenAnyway", start: "hasPlan" })).toBe("Early sign, behind, rushed, seen anyway, already has a plan");
  });

  it.each(REPORT_STATES.map((state) => [stateLabel(state), state] as const))("page: %s", (_label, state) => {
    const shown = wordingFor(state, "page");
    expect(pageRequired(state).filter((key) => !shown.includes(key))).toEqual([]);
    expect(pageForbidden(state).filter((key) => shown.includes(key))).toEqual([]);
  });

  it.each(EMAIL_STATES.map((state) => [stateLabel(state), state] as const))("email: %s", (_label, state) => {
    const shown = wordingFor(state, "email");
    expect(emailRequired(state).filter((key) => !shown.includes(key))).toEqual([]);
    expect(emailForbidden(state).filter((key) => shown.includes(key))).toEqual([]);
  });

  it("lists every line an email can hold in the email's order, once", () => {
    const emailKeys = WORDING_KEYS.filter((key) => WORDING[key].on !== "page");
    expect([...EMAIL_ORDER].sort()).toEqual([...emailKeys].sort());
    expect(new Set(EMAIL_ORDER).size).toBe(EMAIL_ORDER.length);
  });

  it.each(EMAIL_STATES.map((state) => [stateLabel(state), state] as const))("email order: %s", (_label, state) => {
    const shown = wordingFor(state, "email");
    const body = shown.filter((key) => !key.startsWith("email.subject") && !key.startsWith("email.greeting"));
    const comparison = shown.filter((key) => COMPARISONS.includes(key));
    if (state.rush === "none" && state.status !== "clear") {
      // The headline opens the email, and the level line (one of its alternatives) comes right after it.
      expect(body[0]).toBe("email.headline");
      expect(comparison).toEqual(comparisonLines(state));
      expect(body.slice(1, 1 + comparison.length)).toEqual(comparison);
    } else {
      expect(shown).not.toContain("email.headline");
      expect(comparison).toEqual([]);
      if (state.status === "clear") expect(body.slice(0, 2)).toEqual(["where.clearLevel", "where.clearLine"]);
      else expect(body[0]).toBe("rushed.body");
    }
    expect(shown.at(-1)).toBe("email.reason");
  });

  it.each(EMAIL_STATES.map((state) => [stateLabel(state), state] as const))("email call prompt and buttons: %s", (_label, state) => {
    const shown = wordingFor(state, "email");
    // One call prompt at most: the email's own call line, or the Clear email's "Book a call" button. Never the page's.
    const callPrompts = shown.filter((key) => ["email.callLine", "next.clearButton", "next.callAsk", "next.callLink", "next.clearHead"].includes(key));
    const offersCall = state.rush === "none" && !has(state);
    expect(callPrompts).toEqual(!offersCall ? (state.status === "clear" ? ["next.clearButton"] : []) : state.status === "clear" ? ["next.clearButton"] : ["email.callLine"]);
    // The buttons and links that may show are the email's actions when everything is on offer, the main button first;
    // with less on offer, the actions are some of them, in the same order.
    const shownActions = shown.filter((key) => ["rushed.retake", "next.clearButton", "email.button", "email.buttonPlain", "email.dashboard"].includes(key));
    const most = emailActions(state, ALL_FACTS);
    expect(most).not.toBeNull();
    expect(shownActions).toEqual([most!.button, ...most!.links]);
    for (const facts of FACTS) {
      const actions = emailActions(state, facts)!;
      const keys = [actions.button, ...actions.links];
      expect(shownActions.filter((key) => keys.includes(key))).toEqual(keys);
    }
  });

  it("makes the already-has-a-plan email the standard one without the Workbook 1 line or the call line, button See the report", () => {
    const hasPlan = wordingFor({ status: "placed", fit: "at", rush: "none", start: "hasPlan" }, "email");
    const standard = wordingFor({ status: "placed", fit: "at", rush: "none", start: "new" }, "email");
    expect(standard.filter((key) => !hasPlan.includes(key))).toEqual(["reach.workbookStart", "email.button", "email.callLine"]);
    expect(hasPlan.filter((key) => !standard.includes(key))).toEqual(["email.buttonPlain"]);
    expect(emailActions({ status: "early", fit: "behind", rush: "none", start: "hasPlan" }, ALL_FACTS)).toEqual({ button: "email.buttonPlain", links: [] });
    expect(fillWording("email.buttonPlain", {})).toBe("See the report");
  });

  it("makes Book a call the Clear email's main button, with See [child]'s report as a link under it", () => {
    expect(emailActions({ status: "clear", fit: null, rush: "none", start: "new" }, ALL_FACTS)).toEqual({ button: "next.clearButton", links: ["email.button"] });
    expect(emailActions({ status: "clear", fit: null, rush: "none", start: "hasPlan" }, ALL_FACTS)).toEqual({ button: "next.clearButton", links: ["email.button", "email.dashboard"] });
    expect(wordingFor({ status: "clear", fit: null, rush: "none", start: "written" }, "email")).toEqual([
      "email.subject", "email.greeting", "email.greetingNoName", "where.clearLevel", "where.clearLine", "where.clearGap", "where.higherSoon", "found.causeOne", "found.causeTwo", "next.clearButton", "email.button", "email.reason",
    ]);
    expect(fillWording("next.clearButton", {})).toBe("Book a call");
    expect(fillWording("email.button", { child: "Sam" })).toBe("See Sam's report");
    expect(emailActions({ status: "placed", fit: "at", rush: "seenAnyway", start: "new" }, ALL_FACTS)).toBeNull();
  });

  it("offers the dashboard in the Clear email only when a v2 book exists, not for a v1 card, v1 books or a plan alone", () => {
    const clearHasPlan: ReportState = { status: "clear", fit: null, rush: "none", start: "hasPlan" };
    expect(emailActions(clearHasPlan, { retakeAvailable: true, v2Book: false })).toEqual({ button: "next.clearButton", links: ["email.button"] });
    expect(emailActions(clearHasPlan, { retakeAvailable: false, v2Book: true })).toEqual({ button: "next.clearButton", links: ["email.button", "email.dashboard"] });
    // A v2 book with no plan state is not a state the report has: the dashboard keys on both.
    expect(emailActions({ ...clearHasPlan, start: "written" }, { retakeAvailable: true, v2Book: true })).toEqual({ button: "next.clearButton", links: ["email.button"] });
  });

  it("offers Retake the test in the rushed email only while the retake is unused", () => {
    for (const start of ["new", "written", "hasPlan"] as const) {
      const rushed: ReportState = { status: "placed", fit: "behind", rush: "rushed", start };
      expect(emailActions(rushed, { retakeAvailable: true, v2Book: false })).toEqual({ button: "rushed.retake", links: ["email.buttonPlain"] });
      expect(emailActions(rushed, { retakeAvailable: false, v2Book: false })).toEqual({ button: "email.buttonPlain", links: [] });
    }
  });

  it.each([
    {
      retakeAvailable: true,
      body: "Sam answered a lot of questions very quickly, so this result may not show what they really know. A retake usually gives a clearer picture.",
      button: "Retake the test",
      links: ["See the report"],
    },
    {
      retakeAvailable: false,
      body: "Sam answered a lot of questions very quickly, so this result may not show what they really know.",
      button: "See the report",
      links: [],
    },
  ])("writes the rushed email when retakeAvailable is $retakeAvailable", ({ retakeAvailable, body, button, links }) => {
    const state: ReportState = { status: "placed", fit: "behind", rush: "rushed", start: "new" };
    const facts = { retakeAvailable, v2Book: false };
    const content = wordingFor(state, "email", facts).slice(3, -1);
    expect(content.map((key) => key === "rushed.body" || key === "rushed.bodyNoRetake"
      ? fillWording(key, { child: "Sam" })
      : fillAny(key, {}))).toEqual([body, button, ...links]);
    const actions = emailActions(state, facts);
    expect(actions && {
      button: fillAny(actions.button, {}),
      links: actions.links.map((key) => fillAny(key, {})),
    }).toEqual({ button, links });
  });

  it("orders an early-sign, ahead, new-start email: headline, comparison, then the rest, with one call line", () => {
    expect(wordingFor({ status: "early", fit: "ahead", rush: "none", start: "new" }, "email")).toEqual([
      "email.subject", "email.greeting", "email.greetingNoName", "email.headline", "where.ahead", "where.aheadMore", "where.aheadCalc", "where.floorEarly", "email.strength",
      "found.causeOne", "found.causeTwo", "found.causeChecked", "found.causeNotChecked", "reach.workbookStart", "where.early",
      "email.button", "email.callLine", "email.reason",
    ]);
  });

  it("keeps the measured level and goal when the child already has a plan, and hides the road", () => {
    const shown = wordingFor({ status: "placed", fit: "behind", rush: "none", start: "hasPlan" }, "page");
    expect(shown).toEqual(expect.arrayContaining(["where.startLabel", "where.level", "where.startWork", "where.goal", "where.goalTimingPace", "next.dashboard"]));
    expect(shown.filter((key) => key.startsWith("reach."))).toEqual([]);
  });

  it.each(REPORT_STATES.filter(has).flatMap((state) => (["page", "email"] as const).map((medium) => [stateLabel(state), medium, state] as const)))(
    "shows no months line when the child already has a plan: %s, %s", (_label, medium, state) => {
      // Spec v19: in "already has a plan", M and every "in about [M] months" line are hidden.
      const shown = medium === "email" && state.rush === "seenAnyway" ? [] : wordingFor(state, medium);
      expect(shown.filter((key) => slotsOfText(WORDING[key].text).includes("months") || /\bin about\b/i.test(WORDING[key].text))).toEqual([]);
    });
});

// One valid value for every slot, so every template can be filled.
const SAMPLE: Record<keyof typeof SLOT_TYPES, unknown> = {
  child: "Sam", parent: "Alex", region: "Quebec", testDate: "December 5, 2026", year: 2026, level: "Level 6", W: "Grade 6", S: "Secondary 1",
  G: "Grade 7", next: "Grade 7", afterS: "Secondary 2", L: "Grade 5", months: 3, steps: 3, topics: 7, n: 4, i: 2, N: 20, r: 3, a: 4, count: 3, k: 2,
  by: [8, 9], wrote: "2/10", start: topic("6-4"), strength: topic("7-2"), gaps: [topic("5-9"), topic("6-4")], weak: [topic("6-4")], planLink: "unicalearning.com/p/k7", callLink: "https://unicalearning.com/r/call?key=k7",
};
const CALC_SAMPLE = { ...SAMPLE, child: "Ava", region: "British Columbia", level: "Calc 1", W: "Calc 1", S: "Grade 12", G: "Calc 2", next: "Calc 2", afterS: "Grade 12", months: 1, steps: 1, topics: 1, r: 0, a: 1, i: 1, N: 1, n: 1, by: [7], gaps: [topic("7-2")] };

describe("fillWording", () => {
  it("fills every slot and keeps a topic name lower case mid-sentence", () => {
    expect(fillWording("reach.workbookStart", { start: topic("6-4"), i: 4, N: 20, W: "Grade 6" })).toBe("Workbook 1 starts with adding three fractions, topic 4 of 20 in Grade 6.");
    expect(fillWording("where.behind", { level: "Level 6", W: "Grade 6", child: "Sam", S: "Grade 7" })).toBe("Level 6 matches Grade 6. Sam is in Grade 7 at school.");
    expect(fillWording("found.causeChecked", { start: topic("7-2") })).toBe("The test checked the skills under BEDMAS with negatives and found no gaps there.");
  });

  it("joins one or two topics and keeps the first one as written at the start of a sentence", () => {
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), topic("6-4")] })).toBe("Likely causes: adding fractions with different denominators and adding three fractions.");
    expect(fillWording("email.strength", { strength: factRowName("addition") })).toBe("Strong at addition facts: every question right.");
  });

  it("writes counts with their words", () => {
    expect(fillWording("reach.goalMonths", { months: 1, child: "Sam", W: "Grade 6", G: "Grade 7" })).toBe("In about 1 month, Sam can master Grade 6 and move on to Grade 7.");
    expect(fillWording("reach.steps", { steps: 3 })).toBe("In 3 steps.");
    expect(fillWording("reach.stepMeta", { W: "Grade 6", topics: 1 })).toBe("Grade 6 · 1 topic");
    expect(fillWording("found.noteDividing", { by: [8, 9] })).toBe("Dividing by 8 and by 9 needs more practice.");
    expect(fillWording("found.noteMultiplying", { by: [6, 7, 8] })).toBe("Multiplying by 6, by 7 and by 8 needs more practice.");
    expect(fillWording("found.right", { r: 1, a: 4 })).toBe("1 of 4 right");
  });

  it("reads Calc levels as Calc, never as a grade", () => {
    expect(fillWording("where.clearLine", { child: "Sam" })).toBe("Sam passed the highest level checked in this test.");
    expect(fillWording("full.levelCalc", { level: "Calc 1" })).toBe("Calc 1 work");
    const { events, onMissing } = collect();
    expect(fillWording("where.at", { level: "Level 6", W: "Grade Calc 1", child: "Sam", S: "Grade 6" }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "where.at", slot: "W", reason: "bad-value" }]);
  });

  it("hides a sentence with a missing slot and logs report_text_missing without the values", () => {
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStart", { start: null, i: 4, N: 20, W: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.behind", { level: "Level 6", child: "Sam", S: "Grade 7" }, { onMissing })).toBeNull();
    expect(events).toEqual([
      { event: "report_text_missing", key: "reach.workbookStart", slot: "start", reason: "no-value" },
      { event: "report_text_missing", key: "where.behind", slot: "W", reason: "no-value" },
    ]);
    expect(JSON.stringify(events)).not.toContain("Sam");
  });

  it("hides a sentence with no template and keeps the unknown key out of the log", () => {
    const { events, onMissing } = collect();
    expect(fillAny("where.somethingNew", {}, { onMissing })).toBeNull();
    expect(fillAny("Sam's answers: 2/10, sam@example.com", {}, { onMissing })).toBeNull();
    expect(events).toEqual([
      { event: "report_text_missing", key: UNKNOWN_KEY, reason: "no-template" },
      { event: "report_text_missing", key: UNKNOWN_KEY, reason: "no-template" },
    ]);
    const logged = JSON.stringify(events);
    for (const raw of ["somethingNew", "Sam", "2/10", "example.com"]) expect(logged).not.toContain(raw);
  });

  it("checks school grades, the test date and steps strictly", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.behind", { level: "Level 6", W: "Grade 6", child: "Sam", S: "Calc 1" }, { onMissing })).toBeNull();
    expect(fillWording("reach.thenBehind", { afterS: "Calc 2", child: "Sam" }, { onMissing })).toBeNull();
    expect(fillWording("where.at", { level: "Level 6", W: "Secondary 3", child: "Sam", S: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("header.resultsFrom", { testDate: "Invalid Date" }, { onMissing })).toBeNull();
    expect(fillWording("header.resultsFrom", { testDate: String(new Date(Number.NaN)) }, { onMissing })).toBeNull();
    expect(fillWording("header.resultsFrom", { testDate: "February 30, 2026" }, { onMissing })).toBeNull();
    expect(fillWording("header.resultsFrom", { testDate: "2026-12-05" }, { onMissing })).toBeNull();
    expect(fillWording("reach.steps", { steps: 9 }, { onMissing })).toBeNull();
    expect(fillWording("reach.steps", { steps: 4 }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([
      ["S", "bad-value"], ["afterS", "bad-value"], ["W", "bad-value"], ["testDate", "bad-value"], ["testDate", "bad-value"], ["testDate", "bad-value"],
      ["testDate", "bad-value"], ["steps", "bad-value"], ["steps", "bad-value"],
    ]);
    expect(fillWording("where.behind", { level: "Level 6", W: "Grade 6", child: "Sam", S: "Secondary 1" })).toBe("Level 6 matches Grade 6. Sam is in Secondary 1 at school.");
    expect(fillWording("where.goal", { G: "Secondary 1" })).toBe("Secondary 1");
    expect(fillWording("where.goal", { G: "Calc 1" })).toBe("Calc 1");
    expect(fillWording("header.resultsFrom", { testDate: "February 29, 2028" })).toBe("Results from: February 29, 2028");
  });

  it("refuses values that break their type or the counts", () => {
    const { events, onMissing } = collect();
    expect(fillWording("reach.goalMonths", { months: 7, child: "Sam", W: "Grade 6", G: "Grade 7" }, { onMissing })).toBeNull();
    expect(fillWording("reach.goalMonths", { months: 2.5, child: "Sam", W: "Grade 6", G: "Grade 7" }, { onMissing })).toBeNull();
    expect(fillWording("found.right", { r: 5, a: 4 }, { onMissing })).toBeNull();
    expect(fillWording("found.right", { r: 0, a: 0 }, { onMissing })).toBeNull();
    expect(fillWording("reach.workbookStart", { start: topic("6-4"), i: 21, N: 20, W: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.title", { child: "  " }, { onMissing })).toBeNull();
    // A raw string is not a topic name: only the topic-name seam makes one.
    expect(fillWording("reach.workbookStill", { start: "Adding three fractions" as unknown as TopicName }, { onMissing })).toBeNull();
    expect(events.map((e) => e.reason)).toEqual(["bad-value", "bad-value", "bad-counts", "bad-counts", "bad-counts", "bad-value", "bad-value"]);
  });

  it("logs to the server by default", () => {
    const logged: unknown[][] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => { logged.push(args); };
    try {
      expect(fillWording("where.title", {})).toBeNull();
    } finally {
      console.warn = warn;
    }
    expect(logged).toEqual([["[report] report_text_missing", JSON.stringify({ event: "report_text_missing", key: "where.title", slot: "child", reason: "no-value" })]]);
  });
});

describe("topic names", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("reads the generator's titles and nothing else", async () => {
    const read = async (ids: readonly string[]): Promise<Record<string, string>> => (ids.includes("snap-6") ? { "6-4": "  Adding three fractions " } : {});
    const live = await readTopicNames(read, ["snap-6"], LIVE);
    expect(live.name("6-4")).toEqual({ kind: "topic-name", label: "Adding three fractions", placeholder: false });
    expect(live.name("6-5")).toBeNull();
  });

  it("gives a marked placeholder only on test data off production", () => {
    expect(topicNames({}, TEST_DATA).name("6-5")).toEqual({ kind: "topic-name", label: "[Placeholder topic name: Level 6, topic 5]", placeholder: true });
    expect(topicNames({}, TEST_DATA).name("Calc 1-3")?.label).toBe("[Placeholder topic name: Calc 1, topic 3]");
    expect(topicNames({}, LIVE).name("6-5")).toBeNull();
    expect(topicNames({ "6-5": "   " }, LIVE).name("6-5")).toBeNull();
  });

  it("never lets a placeholder into a sentence unless asked, and never in production", () => {
    const placeholder = topicNames({}, TEST_DATA).name("6-4");
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: placeholder }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "reach.workbookStill", slot: "start", reason: "placeholder" }]);
    expect(fillWording("reach.workbookStill", { start: placeholder }, { allowPlaceholders: true })).toBe("Workbook 1 still starts with [Placeholder topic name: Level 6, topic 4].");
  });

  it.each(["VERCEL_ENV", "NEXT_PUBLIC_VERCEL_ENV"])("makes and prints no placeholder when %s is production, whatever the caller asks", (variable) => {
    const placeholder = topicNames({}, TEST_DATA).name("6-4");
    expect(placeholder?.placeholder).toBe(true);
    vi.stubEnv(variable, "production");
    expect(isProductionRuntime()).toBe(true);
    expect(topicNames({}, TEST_DATA).name("6-4")).toBeNull();
    expect(topicNames({ "6-4": "Adding three fractions" }, TEST_DATA).name("6-4")?.placeholder).toBe(false);
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: placeholder }, { allowPlaceholders: true, onMissing })).toBeNull();
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), placeholder!] }, { allowPlaceholders: true, onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["start", "placeholder"], ["gaps", "placeholder"]]);
  });

  it.each([[false], [true]])("refuses a label carrying the placeholder marker whatever its flag says, allowed or not (production: %s)", (production) => {
    if (production) vi.stubEnv("VERCEL_ENV", "production");
    const forged: TopicName = { kind: "topic-name", label: "  [Placeholder topic name: Level 6, topic 4] ", placeholder: false };
    const inside: TopicName = { kind: "topic-name", label: "Review [Placeholder topic name: Level 6, topic 4]", placeholder: false };
    // Flagged, but not written the way the seam writes a placeholder.
    const flaggedOther: TopicName = { kind: "topic-name", label: "Adding three fractions", placeholder: true };
    const flaggedInside: TopicName = { kind: "topic-name", label: "Review [Placeholder topic name: Level 6, topic 4]", placeholder: true };
    const { events, onMissing } = collect();
    for (const allowPlaceholders of [false, true]) {
      for (const bad of [forged, inside, flaggedOther, flaggedInside]) {
        expect(fillWording("reach.workbookStill", { start: bad }, { allowPlaceholders, onMissing })).toBeNull();
        expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), bad] }, { allowPlaceholders, onMissing })).toBeNull();
      }
    }
    expect(events).toHaveLength(16);
    expect(events.every((e) => e.reason === "placeholder")).toBe(true);
  });

  it("prints a flagged placeholder only when allowed off production", () => {
    const placeholder = topicNames({}, TEST_DATA).name("6-4")!;
    expect(fillWording("found.causeOne", { gaps: [placeholder] }, { allowPlaceholders: true })).toBe("Likely cause: [Placeholder topic name: Level 6, topic 4].");
    expect(fillWording("found.causeOne", { gaps: [placeholder] }, { onMissing: () => {} })).toBeNull();
  });

  it.each([[false], [true]])("refuses the placeholder marker in a plain string slot (production: %s)", (production) => {
    if (production) vi.stubEnv("VERCEL_ENV", "production");
    const { events, onMissing } = collect();
    for (const allowPlaceholders of [false, true]) {
      expect(fillWording("header.schoolGrade", { S: "Grade 6", region: "[Placeholder topic name: Level 6, topic 4]" }, { allowPlaceholders, onMissing })).toBeNull();
      expect(fillWording("found.wrote", { child: "Sam [Placeholder topic name: Level 6, topic 4]" }, { allowPlaceholders, onMissing })).toBeNull();
    }
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["region", "placeholder"], ["child", "placeholder"], ["region", "placeholder"], ["child", "placeholder"]]);
  });

  it("knows the production deployment from Vercel's setting", () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(isProductionRuntime()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(isProductionRuntime()).toBe(true);
  });
});

describe("known mistakes", () => {
  it("finds adding the tops and the bottoms only when the answer is exactly that", () => {
    expect(knownMistake("1/4 + 1/6", "2/10", "5/12")).toBe("add-across");
    expect(knownMistake("1/2 + 1/3 + 1/4", "3/9", "1 1/12")).toBe("add-across");
    expect(knownMistake("1/3 + 1/5", "2/8", "8/15")).toBe("add-across");
    expect(knownMistake("1/4 + 1/6", "1/5", "5/12")).toBeNull();
    expect(knownMistake("1/2 + 1/3", "5/6", "5/6")).toBeNull();
    expect(knownMistake("1/2 + 1/3", "10/12", "5/6")).toBeNull();
    expect(knownMistake("56 ÷ 8", "6", "7")).toBeNull();
    expect(knownMistake("2/3 × 3/4", "5/7", "1/2")).toBeNull();
  });

  it("never calls an answer worth the right value a mistake, in any answer format", () => {
    expect(knownMistake("0/2 + 0/3", "0/5", "0")).toBeNull();
    expect(knownMistake("0/2 + 0/3", "0/5", "0/6")).toBeNull();
    expect(knownMistake("1/4 + 1/4", "2/8", "0.5")).toBe("add-across");
    expect(knownMistake("1/2 + 1/2", "2/4", "1")).toBe("add-across");
    expect(knownMistake("3/4 + 1/4", "4/8", "1")).toBe("add-across");
    expect(knownMistake("1/2 + 3/2", "4/4", "2")).toBe("add-across");
    expect(knownMistake("1/2 + 1/2", "2/4", "2/4")).toBeNull();
    // An answer the report cannot read is never called wrong.
    expect(knownMistake("1/4 + 1/6", "2/10", "five twelfths")).toBeNull();
  });

  it("maps each mistake to its sentences", () => {
    const m = KNOWN_MISTAKES["add-across"];
    expect(fixedWording(m.note)).toBe("Added the tops and the bottoms.");
    expect(fixedWording(m.noteAgain)).toBe("Same mistake: added the tops and the bottoms.");
    expect(fillWording(m.detail, { wrote: "2/10" })).toBe("2/10 is what you get by adding the tops and the bottoms separately.");
  });
});

describe("every template, filled", () => {
  // The only dates a sentence may hold are the test date and the copyright year, and only in their own slots; the only
  // fraction is what the child wrote.
  const withoutDateSlots = (text: string, values: Record<string, unknown>) =>
    text.replace(String(values.testDate), "X").replace(String(values.year), "X").replace(String(values.wrote), "X");

  // The level lines need a school grade that fits them; the Calc lines take only a Calc level, the others only a
  // numbered one, so each sample refuses the other's lines as a mismatch.
  const FITTING_S: Partial<Record<WordingKey, string>> = {
    "where.at": "Grade 6", "where.ahead": "Grade 5", "where.aheadMore": "Grade 4",
  };
  const NOT_FOR: Record<"a level" | "Calc", readonly WordingKey[]> = {
    "a level": ["where.aheadCalc", "full.levelCalc"],
    Calc: ["where.behind", "where.at", "where.ahead", "where.aheadMore", "where.startWork", "full.level"],
  };
  it.each([["a level", SAMPLE], ["Calc", CALC_SAMPLE]] as const)("fills with %s and keeps the copy rules", (name, sample) => {
    for (const key of WORDING_KEYS) {
      const values = name === "a level" && FITTING_S[key] ? { ...sample, S: FITTING_S[key] } : sample;
      const { events, onMissing } = collect();
      const text = fillAny(key, values, { onMissing });
      expect([key, events]).toEqual([key, NOT_FOR[name].includes(key) ? [{ event: "report_text_missing", key, reason: "mismatch" }] : []]);
      expect([key, copyRuleProblems(withoutDateSlots(text ?? "", values))]).toEqual([key, []]);
    }
  });

  it("prints the test date and the copyright year only in their own slots", () => {
    expect(fillWording("header.resultsFrom", { testDate: "December 5, 2026" })).toBe("Results from: December 5, 2026");
    expect(fillWording("footer.line", { year: 2026 })).toBe("© 2026 Unica Learning · unicalearning.com");
    const { events, onMissing } = collect();
    expect(fillWording("header.schoolGrade", { S: "Grade 6", region: "Ready by Dec. 5" }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "header.schoolGrade", slot: "region", reason: "copy-rule" }]);
  });

  it("refuses a topic name holding a percentage or a date, and logs no part of it", () => {
    const named = topicNames({
      "6-1": "Find 25% of a number", "6-2": "Review by Dec. 5", "6-3": "Fractions, March review", "6-5": "Practice for 12/5/2026",
      "6-6": "Ready by 5 Dec", "6-7": "Tests in 2027", "6-8": "Topic mastered", "6-9": "Due Sept 12",
    }, LIVE);
    const { events, onMissing } = collect();
    for (const code of ["6-1", "6-2", "6-3", "6-5", "6-6", "6-7", "6-8", "6-9"]) {
      expect([code, fillWording("reach.workbookStill", { start: named.name(code) }, { onMissing })]).toEqual([code, null]);
    }
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), named.name("6-1")!] }, { onMissing })).toBeNull();
    expect(events.every((e) => e.reason === "copy-rule" && (e.slot === "start" || e.slot === "gaps"))).toBe(true);
    expect(events).toHaveLength(9);
    expect(JSON.stringify(events)).not.toMatch(/25|Dec|March|2027|mastered|Sept/);
  });

  it("refuses a topic name holding a lower-cased month and day, or a short date in numbers", () => {
    const named = topicNames({ "6-1": "May 5 Review", "6-2": "Review by 12/05", "6-3": "june 5th check", "6-4": "Due 5/12" }, LIVE);
    const { events, onMissing } = collect();
    // Mid-sentence the first letter is lower-cased: "may 5 Review".
    expect(fillWording("reach.workbookStill", { start: named.name("6-1") }, { onMissing })).toBeNull();
    expect(fillWording("found.causeChecked", { start: named.name("6-1") }, { onMissing })).toBeNull();
    expect(fillWording("reach.workbookStill", { start: named.name("6-2") }, { onMissing })).toBeNull();
    expect(fillWording("found.causeOne", { gaps: [named.name("6-2")!] }, { onMissing })).toBeNull();
    expect(fillWording("reach.workbookStill", { start: named.name("6-3") }, { onMissing })).toBeNull();
    expect(fillWording("found.causeWorkbookOne", { weak: [named.name("6-4")!] }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([
      ["start", "copy-rule"], ["start", "copy-rule"], ["start", "copy-rule"], ["gaps", "copy-rule"], ["start", "copy-rule"], ["weak", "copy-rule"],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/12\/05|5\/12|May|june/i);
  });

  it("lets a fraction through where the child wrote one", () => {
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "2/10" })).toBe("2/10 is what you get by adding the tops and the bottoms separately.");
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "12/05" })).toBe("12/05 is what you get by adding the tops and the bottoms separately.");
  });

  it("lets a child named like a month through", () => {
    expect(fillWording("header.title", { child: "June" })).toBe("June's math report");
    expect(fillWording("header.title", { child: "May" })).toBe("May's math report");
    expect(fillWording("where.clearLine", { child: "May" })).toBe("May passed the highest level checked in this test.");
    expect(fillWording("email.greeting", { parent: "April" })).toBe("Hi April,");
  });
});

describe("raw tokens and sparse lists", () => {
  it("refuses a slot value holding an unfilled token", () => {
    const named = topicNames({ "6-1": "{topic}", "6-2": "Adding {{ n }} fractions", "6-3": "Review [child]" }, LIVE);
    const { events, onMissing } = collect();
    for (const code of ["6-1", "6-2", "6-3"]) expect(fillWording("reach.workbookStill", { start: named.name(code) }, { onMissing })).toBeNull();
    expect(fillWording("header.schoolGrade", { S: "Grade 6", region: "{region}" }, { onMissing })).toBeNull();
    expect(fillWording("header.title", { child: "[child]" }, { onMissing })).toBeNull();
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "{wrote}" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([
      ["start", "bad-value"], ["start", "bad-value"], ["start", "bad-value"], ["region", "bad-value"], ["child", "bad-value"], ["wrote", "bad-value"],
    ]);
    // A placeholder the seam made keeps its brackets.
    expect(fillWording("reach.workbookStill", { start: topicNames({}, TEST_DATA).name("6-4") }, { allowPlaceholders: true })).toBe("Workbook 1 still starts with [Placeholder topic name: Level 6, topic 4].");
  });

  it("refuses a list with holes", () => {
    const { events, onMissing } = collect();
    expect(fillWording("found.causeOne", { gaps: Array<TopicName>(1) }, { onMissing })).toBeNull();
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), , ] as unknown as TopicName[] }, { onMissing })).toBeNull();
    expect(fillWording("found.noteMultiplying", { by: Array<number>(1) }, { onMissing })).toBeNull();
    const holed: number[] = [8];
    holed[2] = 9;
    expect(fillWording("found.noteDividing", { by: holed }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["gaps", "bad-value"], ["gaps", "bad-value"], ["by", "bad-value"], ["by", "bad-value"]]);
  });
});

describe("more date forms", () => {
  it.each(["Review on 12-05", "Review on 12 - 05", "may\t5 Review", "may\u00a05 Review", "Ready by Dec\t5", "June 5, 2026", "5\tDec"])("catches %j", (text) => {
    expect(copyRuleProblems(text)).not.toEqual([]);
  });

  it.each(["Multiplying 2-digit by 1-digit numbers", "Grade 12 · 7 topics", "Steps 1 to 3, up to the goal"])("lets %j through", (text) => {
    expect(copyRuleProblems(text)).toEqual([]);
  });

  it("refuses a topic name with a dashed or tabbed date", () => {
    const named = topicNames({ "6-1": "Review on 12-05", "6-2": "May\t5 Review", "6-3": "June 5, 2026" }, LIVE);
    const { events, onMissing } = collect();
    for (const code of ["6-1", "6-2", "6-3"]) expect(fillWording("reach.workbookStill", { start: named.name(code) }, { onMissing })).toBeNull();
    expect(events).toHaveLength(3);
  });

  it("lets a name be a month, never a date", () => {
    const { events, onMissing } = collect();
    expect(fillWording("header.title", { child: "June 5, 2026" }, { onMissing })).toBeNull();
    expect(fillWording("email.greeting", { parent: "May 5" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["child", "copy-rule"], ["parent", "copy-rule"]]);
    expect(fillWording("header.title", { child: "June" })).toBe("June's math report");
    expect(fillWording("email.greeting", { parent: "May" })).toBe("Hi May,");
  });

  it("lets only a bare fraction through in what the child wrote", () => {
    const { events, onMissing } = collect();
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "Review on 12/05" }, { onMissing })).toBeNull();
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "12-05" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["wrote", "copy-rule"], ["wrote", "copy-rule"]]);
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "2/10" })).toBe("2/10 is what you get by adding the tops and the bottoms separately.");
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: "12/05" })).toBe("12/05 is what you get by adding the tops and the bottoms separately.");
  });

  it("keeps every generator title in the repo printable", () => {
    const dir = join(process.cwd(), "docs/workbook-v2-levels");
    const titles: string[] = [];
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === "object") {
        const title = (o as { title?: unknown }).title;
        if (typeof title === "string") titles.push(title);
        Object.values(o).forEach(walk);
      }
    };
    const levels = readdirSync(dir).filter((name) => /^level-\d+$/.test(name));
    for (let n = 3; n <= 12; n++) expect(levels).toContain(`level-${n}`);
    for (const level of levels) {
      const before = titles.length;
      // Level 2 has placement questions and no workbook yet, so its titles are in the draft (UNI-383).
      walk(JSON.parse(readFileSync(join(dir, level, level === "level-2" ? "placement-draft.json" : "topic-map.json"), "utf8")));
      expect(titles.length, level).toBeGreaterThan(before);
    }
    expect(titles.length).toBeGreaterThan(100);
    const names = topicNames(Object.fromEntries(titles.map((t, i) => [`t${i}`, t])), LIVE);
    const refused = titles.filter((_, i) => fillWording("reach.workbookStill", { start: names.name(`t${i}`) }, { onMissing: () => {} }) === null);
    expect(refused).toEqual([]);
  });
});

describe("the typed fill", () => {
  // Whether `fillWording` accepts these arguments, as a type: the checks below fail the type check if it changes.
  type Accepts<A> = A extends FillArgs ? true : false;

  it("ties the slots to one key at compile time", () => {
    expectTypeOf<Accepts<["where.title", { child: string }]>>().toEqualTypeOf<true>();
    expectTypeOf<Accepts<["found.title", Record<string, never>]>>().toEqualTypeOf<true>();
    // A union of keys is taken only with slots that fit every key in it: slots of one key alone are refused.
    expectTypeOf<Accepts<["where.title" | "found.title", { child: string }]>>().toEqualTypeOf<false>();
    expectTypeOf<Accepts<["where.aheadMore" | "where.behind", { k: number }]>>().toEqualTypeOf<false>();
    expectTypeOf<Accepts<["where.behind", { S: string }]>>().toEqualTypeOf<true>();
    // A key with no slots takes no field.
    expectTypeOf<Accepts<["found.title", { child: string }]>>().toEqualTypeOf<false>();
    // A raw string is not a topic name.
    expectTypeOf<Accepts<["reach.workbookStill", { start: string }]>>().toEqualTypeOf<false>();
    expectTypeOf<SlotsOf<"found.title">>().toEqualTypeOf<{ readonly [field: string]: never }>();
    expectTypeOf<SlotsOf<"where.title">>().toEqualTypeOf<{ readonly child?: string | null }>();
    expectTypeOf(fillWording("found.title", {})).toEqualTypeOf<string | null>();
  });
});

describe("Cedric's 2026-12-05 wording", () => {
  const base = { level: "Level 6", W: "Grade 6", child: "Sam" };

  it("heads the two columns with the child's name and no count", () => {
    expect(fillWording("found.strong", { child: "Sam" })).toBe("Sam's strengths");
    expect(fillWording("found.work", { child: "Sam" })).toBe("What Sam needs to work on");
    for (const key of ["found.strong", "found.work"] as const) expect(WORDING[key].text).not.toMatch(/\d|\[(n|count|topics)\]/);
  });

  it("writes the level line for each grade fit", () => {
    expect(fillWording("where.at", { ...base, S: "Grade 6" })).toBe("Level 6 matches Grade 6, Sam's grade at school.");
    expect(fillWording("where.behind", { ...base, S: "Grade 8" })).toBe("Level 6 matches Grade 6. Sam is in Grade 8 at school.");
    expect(fillWording("where.ahead", { ...base, S: "Grade 5" })).toBe("Level 6 matches Grade 6, a grade ahead of Sam's grade at school.");
    expect(fillWording("where.aheadMore", { ...base, k: 2, S: "Grade 4" })).toBe("Level 6 matches Grade 6, 2 grades ahead of Sam's grade at school.");
    expect(fillWording("where.aheadMore", { ...base, k: 3, S: "Grade 3" })).toBe("Level 6 matches Grade 6, 3 grades ahead of Sam's grade at school.");
    const { events, onMissing } = collect();
    expect(fillWording("where.aheadMore", { ...base, k: 1, S: "Grade 5" }, { onMissing })).toBeNull();
    expect(fillWording("where.aheadMore", { ...base, k: 2.5, S: "Grade 4" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["k", "bad-value"], ["k", "bad-value"]]);
  });

  it("checks that the work grade matches the numbered placement", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.startWork", { level: "Level 6", W: "Grade 6" }, { onMissing })).toBe("Grade 6 work");
    expect(fillWording("where.startWork", { level: "Level 6", W: "Grade 7" }, { onMissing })).toBeNull();
    expect(fillWording("where.startWork", { level: "Calc 1", W: "Calc 1" }, { onMissing })).toBeNull();
    expect(events.map(({ reason }) => reason)).toEqual(["mismatch", "mismatch"]);
  });

  it.each(["Calc 1", "Calc 2"])("writes the approved ahead line for %s", (level) => {
    expect(fillWording("where.aheadCalc", { level, child: "Sam" })).toBe(`${level} is ahead of Sam's grade at school.`);
  });

  it.each(REPORT_STATES.filter((s) => s.fit !== null && s.rush !== "rushed").map((state) => [stateLabel(state), state] as const))("shows only its own placement subline: %s", (_label, state) => {
    expect(wordingFor(state, "page").filter((key) => PLACEMENT_SUBLINES.includes(key))).toEqual(placementSublines(state));
  });

  it("validates concise goal timing against the measured grade and supported month range", () => {
    const onMissing = vi.fn();
    expect(fillWording("where.goalTimingMonths", { months: 1, W: "Grade 6", G: "Grade 7" })).toBe("In about 1 month");
    expect(fillWording("where.goalTimingMonths", { months: 3, W: "Grade 6", G: "Secondary 1" })).toBe("In about 3 months");
    expect(fillWording("where.goalTimingMonths", { months: 3, W: "Grade 6", G: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.goalTimingMonths", { months: 7, W: "Grade 6", G: "Grade 7" }, { onMissing })).toBeNull();
  });

  it("writes one goal line, in months or at their own pace, to the school grade when behind", () => {
    expect(fillWording("reach.goalMonths", { months: 3, child: "Sam", W: "Grade 6", G: "Grade 7" })).toBe("In about 3 months, Sam can master Grade 6 and move on to Grade 7.");
    expect(fillWording("reach.goalCatchUpMonths", { months: 2, child: "Sam", W: "Grade 5", G: "Secondary 1" })).toBe("In about 2 months, Sam can master Grade 5 and catch up to Secondary 1, Sam's school grade.");
    expect(fillWording("reach.goalCatchUpPace", { child: "Sam", W: "Grade 5", G: "Grade 8" })).toBe("At their own pace, Sam can master Grade 5 and catch up to Grade 8, Sam's school grade.");
    expect(fillWording("reach.goalPace", { child: "Sam", W: "Grade 6", G: "Grade 7" })).toBe("At their own pace, Sam can master Grade 6 and move on to Grade 7.");
    expect(fillWording("reach.goalPace", { child: "Ava", W: "Grade 12", G: "Calc 1" })).toBe("At their own pace, Ava can master Grade 12 and move on to Calc 1.");
    const removed = ["where.goalBehind", "where.goalAt", "where.goalAhead", "reach.headBehind", "reach.headPace", "reach.headPaceBehind"];
    for (const key of removed) expect(Object.hasOwn(WORDING, key)).toBe(false);
  });

  it("heads the road with the goal and the topics the steps cover", () => {
    expect(fillWording("reach.head", { child: "Sam", G: "Grade 7", topics: 12 })).toBe("Sam's road to Grade 7: 12 topics.");
    expect(fillWording("reach.head", { child: "Sam", G: "Grade 7", topics: 1 })).toBe("Sam's road to Grade 7: 1 topic.");
  });
});

describe("round 5 checks", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("prints a level line only when the level, the work grade and the school grade agree", () => {
    const { events, onMissing } = collect();
    // A Calc line for a numbered level, and a numbered line for a Calc level.
    expect(fillWording("where.aheadCalc", { level: "Level 6", child: "Test" }, { onMissing })).toBeNull();
    expect(fillWording("full.levelCalc", { level: "Level 6" }, { onMissing })).toBeNull();
    expect(fillWording("full.level", { level: "Calc 1", W: "Calc 1" }, { onMissing })).toBeNull();
    expect(fillWording("where.at", { level: "Calc 1", W: "Calc 1", child: "Test", S: "Grade 12" }, { onMissing })).toBeNull();
    // Level N with Grade N only.
    expect(fillWording("where.behind", { level: "Level 8", W: "Grade 6", child: "Test", S: "Grade 9" }, { onMissing })).toBeNull();
    expect(fillWording("full.level", { level: "Level 6", W: "Grade 7" }, { onMissing })).toBeNull();
    // Behind needs a school grade above the work, at an equal one, ahead one below, k grades ahead exactly k below.
    expect(fillWording("where.behind", { level: "Level 8", W: "Grade 8", child: "Test", S: "Grade 5" }, { onMissing })).toBeNull();
    expect(fillWording("where.behind", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.at", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 7" }, { onMissing })).toBeNull();
    expect(fillWording("where.ahead", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 7" }, { onMissing })).toBeNull();
    expect(fillWording("where.ahead", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 4" }, { onMissing })).toBeNull();
    expect(fillWording("where.aheadMore", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 5", k: 2 }, { onMissing })).toBeNull();
    expect(fillWording("where.aheadMore", { level: "Level 6", W: "Grade 6", child: "Test", S: "Grade 2", k: 3 }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.key, e.reason])).toEqual([
      ["where.aheadCalc", "mismatch"], ["full.levelCalc", "mismatch"], ["full.level", "mismatch"], ["where.at", "mismatch"],
      ["where.behind", "mismatch"], ["full.level", "mismatch"],
      ["where.behind", "mismatch"], ["where.behind", "mismatch"], ["where.at", "mismatch"], ["where.ahead", "mismatch"], ["where.ahead", "mismatch"],
      ["where.aheadMore", "mismatch"], ["where.aheadMore", "mismatch"],
    ]);
    expect(JSON.stringify(events)).not.toContain("Test");
  });

  it.each([
    ["reach.goalMonths", { months: 3, child: "Sam", W: "Grade 6", G: "Grade 6" }],
    ["reach.goalMonths", { months: 3, child: "Sam", W: "Grade 6", G: "Grade 3" }],
    ["reach.goalPace", { child: "Sam", W: "Grade 6", G: "Grade 3" }],
    ["reach.goalPace", { child: "Sam", W: "Grade 12", G: "Kindergarten" }],
    ["reach.goalPace", { child: "Sam", W: "Calc 2", G: "Calc 1" }],
    ["reach.goalCatchUpMonths", { months: 3, child: "Sam", W: "Grade 6", G: "Grade 5" }],
    ["reach.goalCatchUpPace", { child: "Sam", W: "Grade 6", G: "Grade 6" }],
  ] as const)("requires a goal above the work grade for %s with %j", (key, slots) => {
    const { events, onMissing } = collect();
    expect(fillAny(key, slots, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key, reason: "mismatch" }]);
  });

  it("needs the school grade for the at and ahead lines, though they do not print it", () => {
    const { events, onMissing } = collect();
    // @ts-expect-error The school grade is required even when the line omits it.
    expect(fillWording("where.at", { level: "Level 6", W: "Grade 6", child: "Test" }, { onMissing })).toBeNull();
    expect(fillAny("where.ahead", { level: "Level 6", W: "Grade 6", child: "Test" }, { onMissing })).toBeNull();
    expect(fillAny("where.aheadMore", { level: "Level 6", W: "Grade 6", child: "Test", k: 2 }, { onMissing })).toBeNull();
    expect(fillAny("where.ahead", { level: "Level 6", W: "Grade 6", child: "Test", S: "Calc 1" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["S", "no-value"], ["S", "no-value"], ["S", "no-value"], ["S", "bad-value"]]);
    expectTypeOf<Pick<SlotsOf<"where.ahead">, "S">>().toEqualTypeOf<{ readonly S: string | null }>();
    expectTypeOf<Pick<SlotsOf<"where.aheadMore">, "S">>().toEqualTypeOf<{ readonly S: string | null }>();
  });

  it("compares grades in the region's words", () => {
    expect([gradeNumber("Kindergarten"), gradeNumber("Grade 6"), gradeNumber("Secondary 1"), gradeNumber("Secondary 5"), gradeNumber("Level 12"), gradeNumber("Calc 1")]).toEqual([0, 6, 7, 11, 12, 13]);
    expect(fillWording("where.behind", { level: "Level 6", W: "Grade 6", child: "Test", S: "Secondary 1" })).toBe("Level 6 matches Grade 6. Test is in Secondary 1 at school.");
    expect(fillWording("where.at", { level: "Level 7", W: "Grade 7", child: "Test", S: "Secondary 1" })).toBe("Level 7 matches Grade 7, Test's grade at school.");
    expect(fillWording("where.ahead", { level: "Level 1", W: "Grade 1", child: "Test", S: "Kindergarten" })).toBe("Level 1 matches Grade 1, a grade ahead of Test's grade at school.");
    expect(fillWording("where.aheadMore", { level: "Level 9", W: "Grade 9", child: "Test", S: "Grade 7", k: 2 })).toBe("Level 9 matches Grade 9, 2 grades ahead of Test's grade at school.");
    expect(fillWording("full.level", { level: "Level 6", W: "Grade 6" })).toBe("Level 6 · Grade 6 work");
  });

  it("refuses a link holding a raw token, the placeholder marker or a malformed address", () => {
    const { events, onMissing } = collect();
    const bad = [
      "unicalearning.com/[child]", "unicalearning.com/{plan}", "unicalearning.com/%5Bchild%5D", "unicalearning.com/%7B%7Bplan%7D%7D",
      "unicalearning.com/%5BPlaceholder%20topic%20name%3A%20Level%206%5D", "unicalearning.com/p/%0Ak7", "unicalearning.com/p/%E0%A4%A",
      "https://unicalearning.com/r/[callLink]", "https://user:pass@unicalearning.com/r", "https://", "https://localhost/x", "https://unicalearning.com:8443/r",
      "http://unicalearning.com/r", "javascript:alert(1)", "evil.com/unicalearning.com/p", "unicalearning.com.evil.com/p",
      "unicalearning.com/p k7", "https://unicalearning.com/r\u200B", "https://unicalearning.com/<b>", `https://unicalearning.com/${"x".repeat(300)}`,
    ];
    for (const link of bad) {
      expect([link, fillWording("next.paperScan", { planLink: link }, { onMissing })]).toEqual([link, null]);
      expect([link, fillWording("email.callLine", { callLink: link }, { onMissing })]).toEqual([link, null]);
    }
    expect(events.every((e) => (e.slot === "planLink" || e.slot === "callLink") && (e.reason === "bad-value" || e.reason === "placeholder"))).toBe(true);
    expect(events).toHaveLength(bad.length * 2);
    expect(fillWording("next.paperScan", { planLink: "unicalearning.com/p/k7" })).toBe("Scan or visit unicalearning.com/p/k7");
    expect(fillWording("email.callLine", { callLink: "https://calendly.com/contact-unicalearning/15min?utm_source=report&key=k7" }))
      .toBe("Want to go over the results? Book a free call with our founders: https://calendly.com/contact-unicalearning/15min?utm_source=report&key=k7");
  });

  it.each([
    "https://:@calendly.com/x", "https://@calendly.com/x", "https://calendly.com:443/x",
    "https://CALENDLY.com/x", "https://1.2.3.4/x", "https://0x01020304/x", "https://[2001:db8::1]/x",
  ])("refuses an IP host or rewritten link authority in %s", (callLink) => {
    const { events, onMissing } = collect();
    expect(fillWording("email.callLine", { callLink }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "email.callLine", slot: "callLink", reason: "bad-value" }]);
  });

  it.each([
    "https://calendly.com/x?n=%5Bchi%E2%80%8Bld%5D",
    "https://calendly.com/%255Bchild%255D",
    "https://calendly.com/%5Bplaceholder%20topic%20name%5D",
    "https://calendly.com/%255Bchild%255D?n=25%25",
  ])("refuses a hidden token in %s", (callLink) => {
    const { events, onMissing } = collect();
    expect(fillWording("email.callLine", { callLink }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "email.callLine", slot: "callLink", reason: "bad-value" }]);
  });

  it("keeps a valid escaped percent sign in a link", () => {
    const planLink = "unicalearning.com/p/k7?n=25%25";
    expect(fillWording("next.paperScan", { planLink })).toBe("Scan or visit unicalearning.com/p/k7?n=25%25");
  });

  it.each(["Review on 12.05", "Review on 5.12", "Review on 12.05.", "Due 1.25", "Review 12 . 05", "12.05 review"])("refuses the dotted short date %j outside what the child wrote", (text) => {
    expect(copyRuleProblems(text)).toContain("no-short-dates");
    const named = topicNames({ "6-1": text }, LIVE);
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: named.name("6-1") }, { onMissing })).toBeNull();
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote: text }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["start", "copy-rule"], ["wrote", "copy-rule"]]);
  });

  it("refuses a standalone dotted date as a topic title", () => {
    expect(copyRuleProblems("12.05")).toContain("no-short-dates");
    const named = topicNames({ "6-1": "12.05" }, LIVE);
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: named.name("6-1") }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "reach.workbookStill", slot: "start", reason: "copy-rule" }]);
  });

  it("prints Adding 1.5 and 2.5 as a topic title", () => {
    const text = "Adding 1.5 and 2.5";
    expect(copyRuleProblems(text)).toEqual([]);
    const named = topicNames({ "6-1": text }, LIVE);
    expect(fillWording("reach.workbookStill", { start: named.name("6-1") })).toBe("Workbook 1 still starts with adding 1.5 and 2.5.");
  });

  it.each(["0.5", "2.5", "12.05", "3.75", "-1.5", ".5"])("prints the bare decimal %j where the child wrote it", (wrote) => {
    expect(fillWording("found.mistakeAddAcrossDetail", { wrote })).toBe(`${wrote} is what you get by adding the tops and the bottoms separately.`);
  });

  it.each(["Rounding to 0.5", "Multiplying by 0.25", "Pi is 3.14159", "Version 2.125", "Review 31 . 02"])("lets the decimal in %j through", (text) => {
    expect(copyRuleProblems(text)).toEqual([]);
  });

  it.each(["\u200B", " \u200B ", "\u2060\u200D", "\uFEFF", "\u00AD", "\u3164", "\u2800", "\u00A0\u2003", "\u0301", "\u202E\u202C"])(
    "refuses the visually blank name %j", (blank) => {
      const { events, onMissing } = collect();
      expect(fillWording("header.title", { child: blank }, { onMissing })).toBeNull();
      expect(fillWording("email.greeting", { parent: blank }, { onMissing })).toBeNull();
      expect(fillWording("header.schoolGrade", { S: "Grade 6", region: blank }, { onMissing })).toBeNull();
      expect(fillWording("found.mistakeAddAcrossDetail", { wrote: blank }, { onMissing })).toBeNull();
      expect(events.map((e) => e.reason)).toEqual(["bad-value", "bad-value", "bad-value", "bad-value"]);
    });

  it("refuses a raw token split by an invisible character, and keeps real names with joiners and accents", () => {
    const { events, onMissing } = collect();
    expect(fillWording("header.title", { child: "[chi\u200Bld]" }, { onMissing })).toBeNull();
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["child", "bad-value"]]);
    expect(fillWording("header.title", { child: "Jose\u0301" })).toBe("Jose\u0301's math report");
    expect(fillWording("header.title", { child: "Mi\u200Cna" })).toBe("Mi\u200Cna's math report");
  });

  it.each(["Ava\u2028Lee", "Ava\u2029Lee", "Ava\u0085Lee", "[chiㅤld]", "[chi⠀ld]", "[chi\u115Fld]", "[chi\u1160ld]", "[chi\uFFA0ld]"])(
    "refuses a control, separator or obscured token in the name %j",
    (child) => {
      const { events, onMissing } = collect();
      expect(fillWording("header.title", { child }, { onMissing })).toBeNull();
      expect(events).toEqual([{ event: "report_text_missing", key: "header.title", slot: "child", reason: "bad-value" }]);
    },
  );

  it.each(["[placeholder topic name: Level 6, topic 4]", "[Placeholder\u200B topic name: …]", "[Placeholder  topic name: …]"])(
    "refuses an unmarked placeholder topic name %j", (label) => {
      expect(topicNames({ "6-4": label }, LIVE).name("6-4")).toBeNull();
      const unmarked: TopicName = { kind: "topic-name", label, placeholder: false };
      const { events, onMissing } = collect();
      expect(fillWording("reach.workbookStill", { start: unmarked }, { allowPlaceholders: true, onMissing })).toBeNull();
      expect(events).toEqual([{ event: "report_text_missing", key: "reach.workbookStill", slot: "start", reason: "placeholder" }]);
    },
  );

  it("makes placeholder topic names only in the seam: a forged or copied one never prints", () => {
    const real = topicNames({}, TEST_DATA).name("6-4")!;
    expect(isSeamPlaceholder(real)).toBe(true);
    expect(Object.isFrozen(real)).toBe(true);
    const forged: TopicName = { kind: "topic-name", label: "[Placeholder topic name: Level 6, topic 4]", placeholder: true };
    const copies: TopicName[] = [forged, { ...real }, JSON.parse(JSON.stringify(real)) as TopicName, structuredClone(real), Object.freeze({ ...real })];
    const { events, onMissing } = collect();
    for (const copy of copies) {
      expect(isSeamPlaceholder(copy)).toBe(false);
      expect(fillWording("reach.workbookStill", { start: copy }, { allowPlaceholders: true, onMissing })).toBeNull();
      expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), copy] }, { allowPlaceholders: true, onMissing })).toBeNull();
    }
    expect(events).toHaveLength(copies.length * 2);
    expect(events.every((e) => e.reason === "placeholder")).toBe(true);
    // The seam's own value still prints on test data off production, when allowed.
    expect(fillWording("reach.workbookStill", { start: real }, { allowPlaceholders: true })).toBe("Workbook 1 still starts with [Placeholder topic name: Level 6, topic 4].");
    // It cannot be changed after the seam made it.
    expect(() => { (real as { label: string }).label = "Adding three fractions"; }).toThrow();
  });
});

describe("no AI writes report text", () => {
  it("imports no AI client", () => {
    const dir = join(process.cwd(), "src/lib/report-wording");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      expect([file, /ai-client|ai-openrouter|openrouter|anthropic/i.test(readFileSync(join(dir, file), "utf8"))]).toEqual([file, false]);
    }
  });
});
