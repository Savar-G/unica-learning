import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COPY_RULES, KNOWN_MISTAKES, REPORT_STATES, SLOT_TYPES, WORDING, WORDING_KEYS, copyRuleProblems, factRowName, fillWording,
  fixedWording, isProductionRuntime, knownMistake, readTopicNames, slotsOfText, topicNames, type TextMissingEvent, type TopicName, type WordingKey,
} from "@/lib/report-wording";

const TEST_DATA = { testData: true, production: false };
const LIVE = { testData: false, production: true };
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

  it("has sentences for every state, and an email subject for every state that sends one", () => {
    for (const state of REPORT_STATES) expect(WORDING_KEYS.some((key) => (WORDING[key].states as readonly string[]).includes(state))).toBe(true);
    const subjects = [WORDING["email.subject"], WORDING["email.subjectRushed"]].flatMap((e) => e.states as readonly string[]);
    for (const state of REPORT_STATES.filter((s) => s !== "rushedSeen")) expect(subjects).toContain(state);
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
    ["no-dates", "In about 3 months, by March."],
    ["no-dates", "Ready by 2027."],
    ["strong-not-mastered", "Sam mastered adding three fractions."],
    ["no-should-know", "Sam should already know these."],
    ["no-because", "Sam is behind because of fractions."],
    ["names", "Pagewise report"],
  ])("%s catches %s", (id, text) => {
    expect(copyRuleProblems(text)).toContain(id);
    expect(COPY_RULES.map((rule) => rule.id)).toContain(id);
  });

  it("lets fractions and counts through", () => {
    expect(copyRuleProblems("1/4 + 1/6: 3 of 4 right. This result may be lower.")).toEqual([]);
  });
});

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

  it("hides a sentence with no template", () => {
    const { events, onMissing } = collect();
    expect(fillWording("where.somethingNew" as WordingKey, {}, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "where.somethingNew", reason: "no-template" }]);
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
  it("reads the generator's titles and nothing else", async () => {
    const read = async (ids: readonly string[]): Promise<Record<string, string>> => (ids.includes("snap-6") ? { "6-4": "  Adding three fractions " } : {});
    const live = await readTopicNames(read, ["snap-6"], LIVE);
    expect(live.name("6-4")).toEqual({ kind: "topic-name", label: "Adding three fractions", placeholder: false });
    expect(live.name("6-5")).toBeNull();
  });

  it("gives a marked placeholder only on test data off production", () => {
    expect(topicNames({}, TEST_DATA).name("6-5")).toEqual({ kind: "topic-name", label: "[Placeholder topic name: Level 6, topic 5]", placeholder: true });
    expect(topicNames({}, TEST_DATA).name("Calc 1-3")?.label).toBe("[Placeholder topic name: Calc 1, topic 3]");
    expect(topicNames({}, { testData: true, production: true }).name("6-5")).toBeNull();
    expect(topicNames({}, { testData: false, production: false }).name("6-5")).toBeNull();
    expect(topicNames({ "6-5": "   " }, LIVE).name("6-5")).toBeNull();
  });

  it("never lets a placeholder into a sentence unless asked, and never in production", () => {
    const placeholder = topicNames({}, TEST_DATA).name("6-4");
    const { events, onMissing } = collect();
    expect(fillWording("reach.workbookStill", { start: placeholder }, { onMissing })).toBeNull();
    expect(events).toEqual([{ event: "report_text_missing", key: "reach.workbookStill", slot: "start", reason: "placeholder" }]);
    expect(fillWording("reach.workbookStill", { start: placeholder }, { allowPlaceholders: true })).toBe("Workbook 1 still starts with [Placeholder topic name: Level 6, topic 4].");
  });

  it("knows the production deployment from Vercel's setting", () => {
    expect(isProductionRuntime({ VERCEL_ENV: "production" })).toBe(true);
    expect(isProductionRuntime({ VERCEL_ENV: "preview" })).toBe(false);
    expect(isProductionRuntime({})).toBe(false);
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

  it("maps each mistake to its sentences", () => {
    const m = KNOWN_MISTAKES["add-across"];
    expect(fixedWording(m.note)).toBe("Added the tops and the bottoms.");
    expect(fixedWording(m.noteAgain)).toBe("Same mistake: added the tops and the bottoms.");
    expect(fillWording(m.detail, { wrote: "2/10" })).toBe("2/10 is what you get by adding the tops and the bottoms separately.");
  });
});

describe("filled sentences across states", () => {
  const sam = { child: "Sam" };
  const filled = [
    fillWording("header.title", sam),
    fillWording("header.schoolGrade", { S: "Secondary 3", region: "Quebec" }),
    fillWording("where.at", { ...sam, W: "Grade 3" }),
    fillWording("where.ahead", { ...sam, W: "Grade 9" }),
    fillWording("where.goalBehind", { ...sam, W: "Grade 6", S: "Grade 7" }),
    fillWording("where.goalAt", { W: "Grade 12", next: "Calc 1" }),
    fillWording("where.caution", sam),
    fillWording("reach.head", { ...sam, months: 3, W: "Grade 6", next: "Grade 7" }),
    fillWording("reach.headPaceBehind", { ...sam, W: "Grade 4", S: "Grade 6" }),
    fillWording("reach.workbookBelow", { L: "Grade 5" }),
    fillWording("found.causeWorkbookOne", { weak: [topic("6-4")] }),
    fillWording("next.clearHead", sam),
    fillWording("rushed.body", sam),
    fillWording("full.laterNote", sam),
    fillWording("email.subjectRushed", sam),
    fillWording("email.headline", { ...sam, level: "Level 6" }),
    fillWording("email.callLine", { callLink: "https://unicalearning.com/r/call?key=abc" }),
  ];

  it("fills and keeps the copy rules", () => {
    for (const text of filled) {
      expect(text).not.toBeNull();
      expect([text, copyRuleProblems(text ?? "")]).toEqual([text, []]);
    }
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
