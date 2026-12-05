import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COPY_RULES, EMAIL_ORDER, EMAIL_STATES, KNOWN_MISTAKES, REPORT_STATES, SLOT_TYPES, UNKNOWN_KEY, WORDING, WORDING_KEYS, copyRuleProblems, emailActions, factRowName, fillWording,
  fixedWording, isProductionRuntime, knownMistake, readTopicNames, slotsOfText, stateLabel, topicNames, wordingFor,
  type ReportState, type TextMissingEvent, type TopicName, type WordingKey,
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
const starting = (state: ReportState) => state.status !== "clear" && state.rush !== "rushed" && !has(state);

function pageRequired(state: ReportState): WordingKey[] {
  const keys: WordingKey[] = ["header.title", "header.schoolGrade", "header.resultsFrom", "footer.line"];
  if (state.rush === "rushed") return [...keys, "rushed.title", "rushed.body", "rushed.retake", "rushed.seeAnyway"];
  keys.push("header.print", "where.title", "where.label", "found.title", "found.strong", "found.work", "found.right", "found.emptyWork", "found.causeOne",
    "full.title", "full.lead", "full.open", "full.adapts", "next.band");
  if (state.status === "clear") return [...keys, "where.clearLevel", "where.clearLine", "next.clearHead", "next.clearButton", ...(has(state) ? ["next.dashboard" as const] : [])];
  const fit = state.fit;
  keys.push("where.level", "where.line", "where.goalLabel", "where.goal", "where.goalMonths", "where.goalPace",
    fit === "behind" ? "where.behind" : fit === "at" ? "where.at" : "where.ahead",
    fit === "behind" ? "where.goalBehind" : fit === "at" ? "where.goalAt" : "where.goalAhead",
    "found.causeChecked", "found.causeNotChecked",
    "reach.title", ...(fit === "behind" ? ["reach.headBehind", "reach.headPaceBehind", "reach.thenBehind"] as const : ["reach.head", "reach.headPace", "reach.then"] as const),
    "reach.steps", "reach.startsHere", "reach.goal", "reach.stepMeta", "reach.seeEvery");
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
  if (state.status === "clear") keys.push(...of("reach."), ...of("included."), "next.start", "next.head", "next.callLink", "where.level", "where.goal", "where.early", "found.causeChecked", "found.causeWorkbookOne");
  else keys.push("where.clearLevel", "where.clearLine", "next.clearHead", "next.clearButton");
  if (!starting(state)) keys.push(...of("included."), "next.start", "next.head", "next.callAsk", "next.callLink", "reach.workbookStart", "reach.workbookStill", "where.early", "found.causeWorkbookOne", "found.causeWorkbookTwo");
  if (state.start !== "new") keys.push("reach.workbookStart", "reach.workbookBelow");
  if (state.start !== "written") keys.push("reach.workbookStill");
  if (!has(state)) keys.push("next.dashboard");
  if (state.status !== "early") keys.push("where.early");
  if (state.fit !== "behind") keys.push("where.behind", "where.goalBehind", "reach.headBehind", "reach.thenBehind");
  if (state.fit !== "at") keys.push("where.at", "where.goalAt");
  if (state.fit !== "ahead") keys.push("where.ahead", "where.goalAhead");
  return keys;
}

function emailRequired(state: ReportState): WordingKey[] {
  const keys: WordingKey[] = ["email.greeting", "email.greetingNoName", "email.reason"];
  if (state.rush === "rushed") return [...keys, "email.subjectRushed", "rushed.body", "rushed.retake", "email.buttonPlain"];
  keys.push("email.subject");
  if (state.status === "clear") return [...keys, "where.clearLine", "next.clearButton", "email.button", ...(has(state) ? ["email.dashboard" as const] : [])];
  keys.push("email.headline", state.fit === "behind" ? "where.behind" : state.fit === "at" ? "where.at" : "where.ahead", "email.strength", "found.causeOne", "found.causeChecked", "found.causeNotChecked");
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
  else keys.push("email.subjectRushed", "rushed.body");
  if (has(state)) keys.push("reach.workbookStart", "reach.workbookStill", "email.callLine", "where.early");
  if (has(state) && state.status !== "clear") keys.push("email.button", "email.dashboard");
  if (state.status === "clear") keys.push("email.headline", "reach.workbookStart", "email.callLine", "email.buttonPlain");
  if (state.status !== "clear" || !has(state)) keys.push("email.dashboard");
  return keys;
}

describe("the sentences of each state", () => {
  it("covers every combination of status, grade, rushed and start", () => {
    expect(REPORT_STATES).toHaveLength(2 * 3 * 3 * 3 + 3);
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
    const comparison = shown.filter((key) => ["where.behind", "where.at", "where.ahead"].includes(key));
    if (state.rush === "none" && state.status !== "clear") {
      // The headline opens the email, and the grade comparison comes right after it.
      expect(body[0]).toBe("email.headline");
      expect(comparison).toHaveLength(1);
      expect(body[1]).toBe(comparison[0]);
    } else {
      expect(shown).not.toContain("email.headline");
      expect(comparison).toEqual([]);
      expect(body[0]).toBe(state.status === "clear" ? "where.clearLine" : "rushed.body");
    }
    expect(shown.at(-1)).toBe("email.reason");
  });

  it.each(EMAIL_STATES.map((state) => [stateLabel(state), state] as const))("email call prompt and buttons: %s", (_label, state) => {
    const shown = wordingFor(state, "email");
    // One call prompt at most: the email's own call line, or the Clear email's "Book a call" button. Never the page's.
    const callPrompts = shown.filter((key) => ["email.callLine", "next.clearButton", "next.callAsk", "next.callLink", "next.clearHead"].includes(key));
    const offersCall = state.rush === "none" && !has(state);
    expect(callPrompts).toEqual(!offersCall ? (state.status === "clear" ? ["next.clearButton"] : []) : state.status === "clear" ? ["next.clearButton"] : ["email.callLine"]);
    // The buttons and links are exactly the email's actions, the main button first.
    const actions = emailActions(state);
    expect(actions).not.toBeNull();
    const shownActions = shown.filter((key) => ["rushed.retake", "next.clearButton", "email.button", "email.buttonPlain", "email.dashboard"].includes(key));
    expect(shownActions).toEqual([actions!.button, ...actions!.links]);
  });

  it("makes the already-has-a-plan email the standard one without the Workbook 1 line or the call line, button See the report", () => {
    const hasPlan = wordingFor({ status: "placed", fit: "at", rush: "none", start: "hasPlan" }, "email");
    const standard = wordingFor({ status: "placed", fit: "at", rush: "none", start: "new" }, "email");
    expect(standard.filter((key) => !hasPlan.includes(key))).toEqual(["reach.workbookStart", "email.button", "email.callLine"]);
    expect(hasPlan.filter((key) => !standard.includes(key))).toEqual(["email.buttonPlain"]);
    expect(emailActions({ status: "early", fit: "behind", rush: "none", start: "hasPlan" })).toEqual({ button: "email.buttonPlain", links: [] });
    expect(fillWording("email.buttonPlain", {})).toBe("See the report");
  });

  it("makes Book a call the Clear email's main button, with See [child]'s report as a link under it", () => {
    expect(emailActions({ status: "clear", fit: null, rush: "none", start: "new" })).toEqual({ button: "next.clearButton", links: ["email.button"] });
    expect(emailActions({ status: "clear", fit: null, rush: "none", start: "hasPlan" })).toEqual({ button: "next.clearButton", links: ["email.button", "email.dashboard"] });
    expect(wordingFor({ status: "clear", fit: null, rush: "none", start: "written" }, "email")).toEqual([
      "email.subject", "email.greeting", "email.greetingNoName", "where.clearLine", "found.causeOne", "found.causeTwo", "next.clearButton", "email.button", "email.reason",
    ]);
    expect(fillWording("next.clearButton", {})).toBe("Book a call");
    expect(fillWording("email.button", { child: "Sam" })).toBe("See Sam's report");
    expect(emailActions({ status: "placed", fit: "at", rush: "seenAnyway", start: "new" })).toBeNull();
  });

  it("orders an early-sign, ahead, new-start email: headline, comparison, then the rest, with one call line", () => {
    expect(wordingFor({ status: "early", fit: "ahead", rush: "none", start: "new" }, "email")).toEqual([
      "email.subject", "email.greeting", "email.greetingNoName", "email.headline", "where.ahead", "email.strength",
      "found.causeOne", "found.causeTwo", "found.causeChecked", "found.causeNotChecked", "reach.workbookStart", "where.early",
      "email.button", "email.callLine", "email.reason",
    ]);
  });

  it("keeps the measured level and goal when the child already has a plan", () => {
    const shown = wordingFor({ status: "placed", fit: "behind", rush: "none", start: "hasPlan" }, "page");
    expect(shown).toEqual(expect.arrayContaining(["where.level", "where.line", "where.goal", "where.goalBehind", "reach.headBehind", "next.dashboard"]));
  });
});

// One valid value for every slot, so every template can be filled.
const SAMPLE: Record<keyof typeof SLOT_TYPES, unknown> = {
  child: "Sam", parent: "Alex", region: "Quebec", testDate: "December 5, 2026", year: 2026, level: "Level 6", W: "Grade 6", S: "Secondary 1",
  G: "Grade 7", next: "Grade 7", afterS: "Secondary 2", L: "Grade 5", months: 3, steps: 3, topics: 7, n: 4, i: 2, N: 20, r: 3, a: 4, count: 3,
  by: [8, 9], wrote: "2/10", start: topic("6-4"), strength: topic("7-2"), gaps: [topic("5-9"), topic("6-4")], weak: [topic("6-4")], planLink: "unicalearning.com/p/k7", callLink: "https://unicalearning.com/r/call?key=k7",
};
const CALC_SAMPLE = { ...SAMPLE, child: "Ava", region: "British Columbia", level: "Calc 1", W: "Calc 1", S: "Grade 12", G: "Calc 1", next: "Calc 2", afterS: "Grade 12", months: 1, steps: 1, topics: 1, r: 0, a: 1, i: 1, N: 1, n: 1, by: [7], gaps: [topic("7-2")] };

describe("fillWording", () => {
  it("fills every slot and keeps a topic name lower case mid-sentence", () => {
    expect(fillWording("reach.workbookStart", { start: topic("6-4"), i: 4, N: 20, W: "Grade 6" })).toBe("Workbook 1 starts with adding three fractions, topic 4 of 20 in Grade 6.");
    expect(fillWording("where.behind", { W: "Grade 6", child: "Sam", S: "Grade 7" })).toBe("That's Grade 6 work. Sam is in Grade 7.");
    expect(fillWording("found.causeChecked", { start: topic("7-2") })).toBe("The test checked the skills under BEDMAS with negatives and found no gaps there.");
  });

  it("joins one or two topics and keeps the first one as written at the start of a sentence", () => {
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), topic("6-4")] })).toBe("Likely causes: adding fractions with different denominators and adding three fractions.");
    expect(fillWording("email.strength", { strength: factRowName("addition") })).toBe("Strong at addition facts: every question right.");
  });

  it("writes counts with their words", () => {
    expect(fillWording("where.goalMonths", { months: 1, child: "Sam" })).toBe("In about 1 month, at Sam's own pace.");
    expect(fillWording("reach.steps", { steps: 3 })).toBe("In 3 steps.");
    expect(fillWording("reach.stepMeta", { W: "Grade 6", topics: 1 })).toBe("Grade 6 · 1 topic");
    expect(fillWording("found.noteDividing", { by: [8, 9] })).toBe("Dividing by 8 and by 9 needs more practice.");
    expect(fillWording("found.noteMultiplying", { by: [6, 7, 8] })).toBe("Multiplying by 6, by 7 and by 8 needs more practice.");
    expect(fillWording("found.right", { r: 1, a: 4 })).toBe("1 of 4 right");
  });

  it("reads Calc levels as Calc, never as a grade", () => {
    expect(fillWording("where.clearLine", { child: "Sam", W: "Calc 2" })).toBe("Sam passed the test's highest level (Calc 2 work).");
    expect(fillWording("full.levelCalc", { level: "Calc 1" })).toBe("Calc 1 work");
    const { events, onMissing } = collect();
    expect(fillWording("where.at", { W: "Grade Calc 1", child: "Sam" }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "where.at", slot: "W", reason: "bad-value" }]);
  });

  it("hides a sentence with a missing slot and logs report_text_missing without the values", () => {
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStart", { start: null, i: 4, N: 20, W: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.behind", { child: "Sam", S: "Grade 7" }, { onMissing })).toBeNull();
    expect(events).toEqual([
      { event: "report_text_missing", key: "reach.workbookStart", slot: "start", reason: "no-value" },
      { event: "report_text_missing", key: "where.behind", slot: "W", reason: "no-value" },
    ]);
    expect(JSON.stringify(events)).not.toContain("Sam");
  });

  it("hides a sentence with no template and keeps the unknown key out of the log", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.somethingNew" as WordingKey, {}, { onMissing })).toBeNull();
    expect(fillWording("Sam's answers: 2/10, sam@example.com" as WordingKey, {}, { onMissing })).toBeNull();
    expect(events).toEqual([
      { event: "report_text_missing", key: UNKNOWN_KEY, reason: "no-template" },
      { event: "report_text_missing", key: UNKNOWN_KEY, reason: "no-template" },
    ]);
    const logged = JSON.stringify(events);
    for (const raw of ["somethingNew", "Sam", "2/10", "example.com"]) expect(logged).not.toContain(raw);
  });

  it("checks school grades, the test date and steps strictly", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.behind", { W: "Grade 6", child: "Sam", S: "Calc 1" }, { onMissing })).toBeNull();
    expect(fillWording("reach.thenBehind", { afterS: "Calc 2", child: "Sam" }, { onMissing })).toBeNull();
    expect(fillWording("where.at", { W: "Secondary 3", child: "Sam" }, { onMissing })).toBeNull();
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
    expect(fillWording("where.behind", { W: "Grade 6", child: "Sam", S: "Secondary 1" })).toBe("That's Grade 6 work. Sam is in Secondary 1.");
    expect(fillWording("where.goal", { G: "Secondary 1" })).toBe("Secondary 1");
    expect(fillWording("where.goal", { G: "Calc 1" })).toBe("Calc 1");
    expect(fillWording("header.resultsFrom", { testDate: "February 29, 2028" })).toBe("Results from: February 29, 2028");
  });

  it("refuses values that break their type or the counts", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.goalMonths", { months: 7, child: "Sam" }, { onMissing })).toBeNull();
    expect(fillWording("where.goalMonths", { months: 2.5, child: "Sam" }, { onMissing })).toBeNull();
    expect(fillWording("found.right", { r: 5, a: 4 }, { onMissing })).toBeNull();
    expect(fillWording("found.right", { r: 0, a: 0 }, { onMissing })).toBeNull();
    expect(fillWording("reach.workbookStart", { start: topic("6-4"), i: 21, N: 20, W: "Grade 6" }, { onMissing })).toBeNull();
    expect(fillWording("where.line", { child: "  " }, { onMissing })).toBeNull();
    // A raw string is not a topic name: only the topic-name seam makes one.
    expect(fillWording("reach.workbookStill", { start: "Adding three fractions" as unknown as TopicName }, { onMissing })).toBeNull();
    expect(events.map((e) => e.reason)).toEqual(["bad-value", "bad-value", "bad-counts", "bad-counts", "bad-counts", "bad-value", "bad-value"]);
  });

  it("logs to the server by default", () => {
    const logged: unknown[][] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => { logged.push(args); };
    try {
      expect(fillWording("where.line", {})).toBeNull();
    } finally {
      console.warn = warn;
    }
    expect(logged).toEqual([["[report] report_text_missing", JSON.stringify({ event: "report_text_missing", key: "where.line", slot: "child", reason: "no-value" })]]);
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

  it.each([[false], [true]])("refuses a label carrying the placeholder marker whatever its flag says (production: %s)", (production) => {
    if (production) vi.stubEnv("VERCEL_ENV", "production");
    const forged: TopicName = { kind: "topic-name", label: "  [Placeholder topic name: Level 6, topic 4] ", placeholder: false };
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: forged }, { onMissing })).toBeNull();
    expect(fillWording("found.causeTwo", { gaps: [topic("5-9"), forged] }, { onMissing })).toBeNull();
    if (production) {
      expect(fillWording("reach.workbookStill", { start: forged }, { allowPlaceholders: true, onMissing })).toBeNull();
      expect(fillWording("found.causeOne", { gaps: [forged] }, { allowPlaceholders: true, onMissing })).toBeNull();
    }
    expect(events.map((e) => [e.slot, e.reason])).toEqual([["start", "placeholder"], ["gaps", "placeholder"], ...(production ? [["start", "placeholder"], ["gaps", "placeholder"]] : [])]);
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

  it.each([["a level", SAMPLE], ["Calc", CALC_SAMPLE]] as const)("fills with %s and keeps the copy rules", (_name, values) => {
    for (const key of WORDING_KEYS) {
      const { events, onMissing } = collect();
      const text = fillWording(key, values as never, { onMissing });
      expect([key, events]).toEqual([key, []]);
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

  it("lets a child named like a month, or named Maya, through", () => {
    expect(fillWording("header.title", { child: "June" })).toBe("June's math report");
    expect(fillWording("header.title", { child: "May" })).toBe("May's math report");
    expect(fillWording("where.clearLine", { child: "May", W: "Calc 2" })).toBe("May passed the test's highest level (Calc 2 work).");
    expect(fillWording("where.line", { child: "Maya" })).toBe("The right place for Maya to start.");
    expect(fillWording("email.greeting", { parent: "April" })).toBe("Hi April,");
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
