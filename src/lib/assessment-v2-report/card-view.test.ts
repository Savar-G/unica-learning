import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlacementReportCard } from "@/components/report-v2-card";
import { REPORT_SAMPLE_WORKSHEETS } from "@/lib/report-sample-worksheets";
import { REPORT_OPENERS, REPORT_SECTIONS } from "@/lib/report-reading";
import { checkedRow } from "@/lib/workbook-v2/bank/test-rows";
import { WORDING } from "@/lib/report-wording";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { describe, expect, it, vi } from "vitest";
import { reportCardView, schoolGradeLabel } from "./card-view";
import { reportQuestions, type ReportQuestion } from "./findings";
import level2 from "../../../docs/workbook-v2-levels/level-2/placement-draft.json";
import level3 from "../../../docs/workbook-v2-levels/level-3/topic-map.json";
import level4 from "../../../docs/workbook-v2-levels/level-4/topic-map.json";
import level5 from "../../../docs/workbook-v2-levels/level-5/topic-map.json";
import level6 from "../../../docs/workbook-v2-levels/level-6/topic-map.json";
import level7 from "../../../docs/workbook-v2-levels/level-7/topic-map.json";
import { reportPath, startLevelName } from "./path";
import { reportTopicLabel } from "./topic-labels";
import type { ReportPlanning } from "./planning";

function testData(): Parameters<typeof reportCardView>[0] & { planning: ReportPlanning } {
  const start = { code: "6-4", title: "Adding unlike fractions", levelId: "six", levelName: "6", index: 4, total: 20 };
  return {
    childName: "Sam", schoolGrade: "Grade 6", regionLabel: "British Columbia", dateLabel: "December 5, 2026",
    dashboardHref: "/account?child=test-child",
    startPlanHref: "/account/report/test?step=plan#rpt-next", callHref: "https://cal.com/unicalearning/15min",
    attempt: {
      grade: 6, levels: [{ levelId: "six", levelName: "6" }],
      topicTitles: { "6-1": "Whole numbers", "6-2": "Equivalent fractions", "6-3": "Fraction comparison", "6-4": start.title, "6-6": "Order of operations" },
      result: {
        rulesVersion: "test", status: "placed", start: { levelId: "six", topicId: "6-4" }, workingLevel: "six", cutStep: null,
        rootCauseStatus: "checked",
        gapTopics: [{ levelId: "six", topicId: "6-2", source: "builds-on", explains: { levelId: "six", topicId: "6-4" } }],
        levelEvidence: [], levels: [], answers: [],
        topicStates: [
          { levelId: "six", topicId: "6-1", state: "passed-test-questions", verdict: true, answers: [true, true] },
          { levelId: "six", topicId: "6-2", state: "not-passed", verdict: false, answers: [true, false] },
          { levelId: "six", topicId: "6-3", state: "passed-test-questions", verdict: true, answers: [true, true, false] },
          { levelId: "six", topicId: "6-4", state: "not-passed", verdict: false, answers: [false, true, true] },
          { levelId: "six", topicId: "6-5", state: "not-finished", verdict: null, answers: [] },
          { levelId: "six", topicId: "6-6", state: "not-passed", verdict: false, answers: [false] },
        ],
      },
    },
    planning: {
      enrolment: "none", workbook1: { ...start, stillStarts: false }, plan: null, liveSnapshotMatches: false,
      path: {
        workingGrade: "Grade 6", goal: { label: "Grade 7", levelName: "7" }, months: 2, stopsAt: null, stretchTopics: 1,
        steps: [{ name: start.title, topics: [start] }], towardGoal: [{ levelName: "6", label: "Grade 6", topics: [start] }], afterGoal: [],
      },
    },
    questions: new Map(),
  };
}

function renderCard(input: Parameters<typeof reportCardView>[0]): string {
  const view = reportCardView(input);
  if (!view) throw new Error("Expected the report card");
  return renderToStaticMarkup(createElement(PlacementReportCard, { view }));
}

function catchUpInput(grade: number, placed: number, first: number) {
  const input = testData();
  const levels = [level3, level4, level5, level6, level7];
  const level = String(placed);
  const topicsByLevel = new Map(levels.map(({ unicaLevel, topics }) => [
    unicaLevel, topics.map(({ code, title }) => ({ code, title: reportTopicLabel(code, title) })),
  ]));
  const topics = topicsByLevel.get(level) ?? [];
  const topic = topics[first - 1];
  const start = { ...topic, levelId: level, levelName: level, index: first, total: topics.length };
  input.attempt.grade = grade;
  input.attempt.levels = levels.map(({ unicaLevel }) => ({ levelName: unicaLevel, levelId: unicaLevel }));
  input.attempt.result = { ...input.attempt.result, workingLevel: level, start: { levelId: level, topicId: start.code }, gapTopics: [], topicStates: [] };
  input.childName = placed === 3 ? "Robin" : "Ava";
  input.schoolGrade = `Grade ${grade}`;
  input.planning.workbook1 = { ...start, stillStarts: false };
  input.planning.path = reportPath({ workingLevelName: level, schoolGrade: grade, start, showProjection: true, topicsByLevel });
  return input;
}

describe("catch-up road", () => {
  it("uses every grade from the start through the school-grade flag", () => {
    const html = renderCard(catchUpInput(7, 3, 1)).split('data-report-section="reach"')[1].split("</section>")[0];
    expect(html).toContain("Robin&#x27;s road to Grade 7: 4 grades.");
    expect([...html.matchAll(/20 topics, Workbooks (\d+ to \d+)/g)].map((match) => match[1]))
      .toEqual(["1 to 5", "6 to 10", "11 to 14", "15 to 19"]);
    expect(html).toMatch(/Order of operations with fractions and decimals.*class="report-v2-road-goal"[^>]*><h4>Grade 7<\/h4><ul><li>Robin&#x27;s school grade, and the goal<\/li>/);
    expect(html).toContain("Then keep going through Grade 8, at Robin&#x27;s own pace.");
    expect(html).toContain("Robin reaches Grade 7 after about Workbook 19, if each topic is mastered the first time. When a topic needs more practice, the next workbook gives it.");
    expect(html).toMatch(/<details class="report-v2-catch-up-book" data-report-print-expand="true" open=""><summary>What Workbook 1 covers/);
    expect(html).toContain("9 pages a day, about 18 minutes");
    expect(html).toContain("(begins)");
    expect(html).not.toMatch(/\b(?:months?|January|February|March|April|May|June|July|August|September|October|November|December|2026)\b/i);
  });

  it("counts only the remaining topics from a partial grade", () => {
    const html = renderCard(catchUpInput(6, 4, 9));
    expect(html).toContain("Ava&#x27;s road to Grade 6: 2 grades.");
    expect(html).toContain("from topic 9 of 20");
    expect(html).toContain("Dividing by two-digit numbers, and simplifying fractions");
    expect(html).toContain("12 topics, Workbooks 1 to 3");
    expect(html).toContain("20 topics, Workbooks 4 to 7");
    expect(html).toContain("Ava reaches Grade 6 after about Workbook 7");
  });

  it("describes a remaining topic when starting later than an approved summary", () => {
    const html = renderCard(catchUpInput(6, 4, 18));
    const firstStretch = html.split('class="report-v2-road-step"')[1].split("</ul>")[0];
    expect(firstStretch).toContain("from topic 18 of 20");
    expect(firstStretch).toContain("Simplifying fractions in one step");
    expect(firstStretch).not.toContain("Multiplying and dividing");
  });

  it("starts each grade in a new workbook, since a workbook holds one level", () => {
    const html = renderCard(catchUpInput(7, 5, 20));
    expect(html).toContain("1 topic, Workbook 1<");
    expect(html).toContain("20 topics, Workbooks 2 to 6");
    expect(html).toContain("Ava reaches Grade 7 after about Workbook 6");
  });

  it("uses each grade's pace when a stretch crosses into Grade 7", () => {
    const html = renderCard(catchUpInput(8, 6, 1));
    expect(html).toContain("20 topics, Workbooks 1 to 5");
    expect(html).toContain("20 topics, Workbooks 6 to 11");
    expect(html).toContain("Ava reaches Grade 8 after about Workbook 11");
  });

  it.each([6, 7])("keeps the original topic road for a Level 6 start in Grade %i", (grade) => {
    const html = renderCard(catchUpInput(grade, 6, 4));
    expect(html).toContain("Ava&#x27;s road to Grade 7: 17 topics.");
    expect(html).toContain("Adding fractions and mixed numbers");
    expect(html).not.toContain("What Workbook 1 covers");
  });
});

function startInput(grade: number, measured: string, code: string) {
  const input = testData();
  const topicsByLevel = new Map([["2", level2.topics.map(({ code, title }) => ({ code, title }))], ...[level3, level4, level5, level6, level7].map(
    ({ unicaLevel, topics }) => [unicaLevel, topics.map(({ code, title }) => ({ code, title: reportTopicLabel(code, title) }))] as const)]);
  const [levelName, number] = code.split("-");
  const topics = topicsByLevel.get(levelName) ?? [];
  const index = Number(number);
  const start = { ...topics[index - 1], levelId: levelName, levelName, index, total: topics.length };
  const levels = [...topicsByLevel.keys()].map((name) => ({ levelId: name, levelName: name }));
  const result = { ...input.attempt.result, workingLevel: measured, start: { levelId: levelName, topicId: code }, gapTopics: [], topicStates: [] };
  input.childName = "Leah";
  input.schoolGrade = `Grade ${grade}`;
  input.attempt = {
    ...input.attempt, grade, liveLevels: { lower: 2, upper: 8 }, levels, result,
    topicTitles: Object.fromEntries([...topicsByLevel.values()].flat().map((topic) => [topic.code, topic.title])),
  };
  input.planning.workbook1 = { ...start, stillStarts: false };
  input.planning.path = reportPath({ workingLevelName: startLevelName(result, levels), schoolGrade: grade, start, showProjection: true, topicsByLevel });
  return input;
}
const sectionOf = (html: string, name: string) => html.split(`data-report-section="${name}"`)[1].split("</section>")[0];
const gap = (topicId: string, weak: string) => ({ levelId: topicId.split("-")[0], topicId, source: "builds-on" as const, explains: { levelId: weak.split("-")[0], topicId: weak } });

describe("the level the child starts in", () => {
  it("is the only level on the report, and the goal is the school grade for a child one grade behind", () => {
    const input = startInput(3, "3", "2-20");
    const view = reportCardView(input);
    expect(view?.placement).toMatchObject({
      level: "Level 2", headline: "Leah starts at Level 2.", levelLine: "Level 2 is Grade 2 work.",
      goal: "Grade 3", goalLine: "The goal is Grade 3.", goalTiming: "Grade 3 is 1 topic away, at Leah's own pace.",
    });
    expect(view?.reach).toMatchObject({
      heading: "Leah's road to Grade 3: 1 topic.", catchUp: null,
      start: "Workbook 1 starts with borrowing across a zero, topic 20 of 20 in Grade 2.",
      goalCard: { grade: "Grade 3", lines: ["Leah's school grade, and the goal", "Then keep going through Grade 4, at Leah's own pace."] },
    });
    expect(view?.reach?.steps.map(({ grade, topics }) => [grade, topics.length])).toEqual([["Grade 2", 1]]);
    const where = sectionOf(renderCard(input), "placement").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(where).toContain("Leah starts at Level 2 . The goal is Grade 3 . Level 2 is Grade 2 work. Grade 3 is 1 topic away, at Leah&#x27;s own pace.");
    expect(where).not.toMatch(/(Level|Grade) [4-9]|Level 3|Grade 3 work|builds/);
  });

  it.each([
    [3, "3", "2-20", "2", "Grade 3", ["Grade 2"]],
    [3, "2", "2-7", "2", "Grade 3", ["Grade 2"]],
    [3, "3", "3-9", "3", "Grade 4", ["Grade 3"]],
    [4, "4", "3-19", "3", "Grade 4", ["Grade 3"]],
    [4, "4", "4-5", "4", "Grade 5", ["Grade 4"]],
    [4, "5", "4-18", "4", "Grade 5", ["Grade 4"]],
    [3, "5", "5-2", "5", "Grade 6", ["Grade 5"]],
    [6, "6", "5-20", "5", "Grade 6", ["Grade 5"]],
  ] as const)("sets the level, goal and road: Grade %i, measured Level %s, start %s", (grade, measured, code, level, goal, road) => {
    const view = reportCardView(startInput(grade, measured, code));
    expect(view?.placement).toMatchObject({ level: `Level ${level}`, levelLine: `Level ${level} is Grade ${level} work.`, goal });
    expect(view?.reach?.catchUp).toBeNull();
    expect([...new Set(view?.reach?.steps.map((step) => step.grade))]).toEqual(road);
  });

  it.each([
    [5, "3", "2-20", "Grade 5", ["Grade 2", "Grade 3", "Grade 4"], "1 topic, Workbook 1<"],
    [4, "3", "2-11", "Grade 4", ["Grade 2", "Grade 3"], "10 topics, Workbooks 1 to 3"],
    [5, "4", "3-20", "Grade 5", ["Grade 3", "Grade 4"], "1 topic, Workbook 1<"],
  ] as const)("shows one step per grade up to the school grade when the start is more than one grade below: Grade %i, measured Level %s, start %s", (grade, measured, code, goal, grades, first) => {
    const input = startInput(grade, measured, code);
    const view = reportCardView(input);
    expect(view?.placement.goal).toBe(goal);
    expect(view?.reach?.catchUp?.grades.map(({ label }) => label)).toEqual(grades);
    expect(renderCard(input)).toContain(first);
  });

  it.each([["3", "2-20", 3], ["2", "2-1", 3], ["3", "2-20", 5]] as const)("offers the plan in the same words as any other report (measured %s, start %s, Grade %s)", (measured, code, grade) => {
    const low = startInput(grade, measured, code), usual = startInput(grade, "3", "3-9");
    const { start: lowStart, ...lowNext } = reportCardView(low)!.next, { start: usualStart, ...usualNext } = reportCardView(usual)!.next;
    expect(lowNext).toEqual(usualNext);
    for (const line of [lowStart, usualStart]) expect(line).toMatch(/^Workbook 1 starts with .+\.$/);
    expect(reportCardView(low)?.next).toMatchObject({ heading: "Ready to start Leah's learning program?", plan: { label: "Start Leah's Plan" } });
    const lowIncluded = reportCardView(low)?.included, usualIncluded = reportCardView(usual)?.included;
    if (!lowIncluded || !usualIncluded) throw new Error("Expected both included sections");
    const { sampleLevel: lowSample, ...lowCopy } = lowIncluded;
    const { sampleLevel: usualSample, ...usualCopy } = usualIncluded;
    expect(lowCopy).toEqual(usualCopy);
    expect(lowSample).toBe("2");
    expect(usualSample).toBe("3");
    expect(renderCard(low)).toContain("Workbook 1 starts with");
    expect(renderCard(low)).not.toMatch(/ready yet|waitlist|builds the adding/);
  });
});

describe("Likely cause for a Level 2 start", () => {
  it("names the gap underneath, with no promise about Workbook 1", () => {
    const input = startInput(3, "3", "2-18");
    input.attempt.result.gapTopics = [gap("2-14", "2-18")];
    const view = reportCardView(input);
    expect(view?.found).toMatchObject({
      cause: "Likely cause: subtracting two-digit numbers with borrowing.", causeHasGap: true, alsoPractise: null,
    });
    expect(sectionOf(renderCard(input), "found")).toContain("<strong>Likely cause:</strong>");
  });

  it("names two gaps the same way", () => {
    const input = startInput(3, "3", "2-16");
    input.attempt.result.gapTopics = [gap("2-6", "2-16"), gap("2-14", "2-16")];
    expect(reportCardView(input)?.found.cause).toMatch(/^Likely causes: adding two-digit numbers with a carry and subtracting two-digit numbers with borrowing\.$/);
    expect(reportCardView(input)?.found.alsoPractise).toBeNull();
  });

});

describe("gaps the result does not link to a weak topic", () => {
  const hole = (topicId: string) => ({ levelId: topicId.split("-")[0], topicId, source: "hole" as const });
  const foundText = (input: Parameters<typeof renderCard>[0]) =>
    sectionOf(renderCard(input), "found").split('<p class="report-v2-cause"')[1]?.split("</p>")[0].replace(/^[^>]*>/, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");

  it("are worth practising, never a likely cause", () => {
    const input = startInput(6, "5", "5-14");
    input.attempt.result.gapTopics = [hole("4-14")];
    expect(reportCardView(input)?.found).toMatchObject({ cause: null, alsoPractise: expect.stringMatching(/^Also worth practising: [^,]+\.$/), causeHasGap: true });
    expect(foundText(input)).toMatch(/^\|Also worth practising:\| /);
    expect(renderCard(input)).not.toContain("Likely cause");
  });

  it("name two in one line", () => {
    const input = startInput(6, "5", "5-14");
    input.attempt.result.gapTopics = [hole("4-13"), hole("4-14")];
    expect(reportCardView(input)?.found).toMatchObject({ cause: null, alsoPractise: expect.stringMatching(/^Also worth practising: .+ and .+\.$/) });
  });

  it("follow the likely cause when there is one of each", () => {
    const input = startInput(6, "5", "5-14");
    input.attempt.result.gapTopics = [hole("4-14"), gap("5-10", "5-14")];
    const { cause, alsoPractise } = reportCardView(input)?.found ?? {};
    expect(cause).toMatch(/^Likely cause: /);
    expect(alsoPractise).toMatch(/^Also worth practising: /);
    expect(foundText(input)).toMatch(/^\|Likely cause:\| .+\.\|Also worth practising:\| .+\.\|$/);
  });

  it("stay worth practising after a top pass, which has no starting topic", () => {
    const input = testData();
    input.attempt.result = { ...input.attempt.result, status: "clear", start: null, gapTopics: [{ levelId: "six", topicId: "6-2", source: "hole" }] };
    expect(reportCardView(input)?.found).toMatchObject({ cause: null, alsoPractise: "Also worth practising: equivalent fractions." });
  });

  it("leave no line when the check under the start did not finish", () => {
    const input = startInput(6, "5", "5-14");
    input.attempt.result.status = "early-sign";
    input.attempt.result.rootCauseStatus = "not-checked";
    const html = renderCard(input);
    expect(html).not.toMatch(/report-v2-cause|far enough|question limit/);
    input.attempt.result.gapTopics = [hole("4-14")];
    expect(foundText(input)).toMatch(/^\|Also worth practising:\| [^|]+\|$/);
  });
});

describe("what the report says is in Workbook 1", () => {
  const strings = (value: unknown): string[] => typeof value === "string" ? [value]
    : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  const hole = { levelId: "five", topicId: "5-2", source: "hole" as const };
  const cases = [2, 3, 4, 5, 6, 7].flatMap((level) => (["placed", "early-sign"] as const).flatMap((status) =>
    (["checked", "not-checked"] as const).flatMap((rootCause) => (["none", "linked", "hole"] as const).map((gaps) => ({ level, status, rootCause, gaps })))));

  it.each(cases)("is only its first topic: Level $level, $status, $rootCause, gap $gaps", ({ level, status, rootCause, gaps }) => {
    const input = startInput(7, String(level), `${level}-4`);
    input.attempt.result.status = status;
    input.attempt.result.rootCauseStatus = rootCause;
    input.attempt.result.gapTopics = gaps === "linked" ? [gap(`${level}-2`, `${level}-4`)]
      : gaps === "hole" ? [{ ...hole, levelId: String(level), topicId: `${level}-2` }] : [];
    const view = reportCardView(input);
    const start = view?.reach?.start;
    expect(start).toMatch(new RegExp(`^Workbook 1 starts with .+, topic 4 of 20 in Grade ${level}\\.$`));
    const claims = strings({ placement: view?.placement, found: view?.found, reach: { ...view?.reach, catchUp: null }, next: view?.next })
      .filter((text) => /Workbook 1|first pages/.test(text));
    const first = start!.slice(0, start!.indexOf(", topic 4 of 20"));
    expect(new Set(claims)).toEqual(new Set([start, `${first}.`]));
    const shown = renderCard(input);
    expect(shown).not.toMatch(/review of the foundations|from the first pages|question limit|far enough/);
  });

  it("has no other Workbook 1 sentence in the approved wording", () => {
    const keys = Object.entries(WORDING).filter(([, { text }]) => /Workbook 1|first pages/.test(text)).map(([key]) => key);
    expect(keys).toEqual(["reach.workbookStart", "reach.workbookFallback", "reach.workbookStill"]);
  });
});

describe("at-grade report view", () => {
  it.each([
    [2, "placed"],
    [2, "early-sign"],
    [3, "placed"],
    [3, "early-sign"],
  ] as const)("uses the usual three lines at the first Level %i topic (%s)", (level, status) => {
    const input = startInput(5, String(level), `${level}-1`);
    input.attempt.liveLevels = { lower: level, upper: 8 };
    input.attempt.result.status = status;
    const view = reportCardView(input);
    expect(view?.placement).toMatchObject({
      headline: `Leah starts at Level ${level}.`, level: `Level ${level}`, levelLine: `Level ${level} is Grade ${level} work.`,
    });
    expect(sectionOf(renderCard(input), "placement")).not.toMatch(/where Leah starts|is in Grade 5 at school|The assessment suggests|question limit|foundations/);
  });

  it("labels the floor as the test recommendation when Workbook 1 retains a different start", () => {
    const input = testData();
    input.attempt = {
      ...input.attempt, liveLevels: { lower: 3, upper: 8 },
      levels: [{ levelId: "three", levelName: "3" }, ...input.attempt.levels],
      topicTitles: { ...input.attempt.topicTitles, "3-1": "Whole numbers" },
      result: { ...input.attempt.result, start: { levelId: "three", topicId: "3-1" }, gapTopics: [] },
    };
    if (!input.planning.workbook1) throw new Error("Expected a workbook start");
    input.planning.workbook1.stillStarts = true;
    const view = reportCardView(input);
    if (!view) throw new Error("Expected the report card");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(sectionOf(html, "placement").replace(/<[^>]*>/g, "")).toContain("Test recommendation: Level\u00a03.");
    expect(html).toContain("The test recommends Level 3, Topic 1, the first available topic.");
    expect(html).toContain("Workbook 1 still starts with adding unlike fractions.");
    expect(html).not.toContain("Sam starts at Level 3");
    expect(html).toContain("Workbook 1 starts in Level 6.");
    expect(html).not.toContain("The test showed where to start");
  });

  it("shows an early result without a workbook plan, a workbook promise or the question limit", () => {
    const input = testData();
    const view = reportCardView({
      ...input, planning: undefined, attempt: {
        ...input.attempt, result: { ...input.attempt.result, status: "early-sign" },
      },
    });
    expect(JSON.stringify(view?.placement)).not.toMatch(/limit|every topic|Workbook 1|foundations/);
    expect(view?.reach).toBeNull();
  });

  it("prints the full top result at the bounded ceiling", () => {
    const input = testData();
    input.attempt = {
      ...input.attempt, liveLevels: { lower: 3, upper: 8 }, higherLevelsComing: true,
      levels: [...input.attempt.levels, { levelId: "eight", levelName: "8" }],
      result: { ...input.attempt.result, status: "clear", workingLevel: null, start: null, gapTopics: [],
        levels: [{ levelId: "eight", passed: true, by: "probe" }] },
    };
    const view = reportCardView(input);
    if (!view) throw new Error("Expected the report card");
    expect(view.placement).toMatchObject({
      headline: "Passed Level 8.",
      clearLine: "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    });
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(sectionOf(html, "placement").replace(/<[^>]*>/g, "")).toContain("Passed Level\u00a08.");
    expect(html).not.toContain(">Clear<");
    expect(html.replaceAll("&#x27;", "'")).toContain(
      "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    );
    expect(view.next.plan).toBeNull();
  });

  it("gives a Level 8 Clear on the waitlist a Grade 9 goal and the usual next step", () => {
    const input = { ...testData(), startPlanHref: null };
    input.planning.enrolment = "none";
    input.attempt = {
      ...input.attempt, liveLevels: { lower: 3, upper: 8 }, higherLevelsComing: true,
      levels: [...input.attempt.levels, { levelId: "eight", levelName: "8" }],
      result: { ...input.attempt.result, status: "clear", workingLevel: null, start: null, gapTopics: [],
        levels: [{ levelId: "eight", passed: true, by: "probe" }] },
    };
    const view = reportCardView({ ...input, clearWaitlist: true });
    if (!view) throw new Error("Expected the report card");
    expect(view.state).toMatchObject({ status: "clear", clearWaitlist: true });
    expect(view.placement).toMatchObject({
      headline: "Passed Level 8.", goal: "Grade 9", goalLine: "The goal is Grade 9.", goalTiming: "Sam works toward Grade 9 at their own pace.",
      clearLine: "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    });
    expect(view.next).toMatchObject({
      heading: "Ready to start Sam's learning program?", plan: null, clearCall: null,
      call: { ask: "Want to go over the results or ask about the program?", label: "Book a free call with our founders.", href: input.callHref },
    });
    expect(view.reach).toBeNull();
    expect(view.included?.items).toHaveLength(4);
    expect(view.included?.sampleLevel).toBe("9");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(html).toContain('<b class="report-v2-goal">Grade\u00a09</b>');
    expect(html).not.toMatch(/What’s next|What&#x27;s next|Join the workbook waitlist|Level 9 workbooks/);
    expect(reportCardView({ ...input, clearWaitlist: true, subdivision: "QC" })?.placement.goal).toBe("Secondary 3");
    const callOnly = reportCardView(input);
    expect(callOnly?.placement.goal).toBeNull();
    expect(callOnly?.next).toMatchObject({ plan: null, call: null, clearCall: { label: "Book a call" } });
    expect(callOnly?.state.clearWaitlist).toBeUndefined();
  });

  it("reports missing top-pass text through the supplied monitor", () => {
    const input = testData();
    input.attempt.result = { ...input.attempt.result, status: "clear", workingLevel: null, start: null };
    input.attempt.result.levels = [{ levelId: "six", passed: true, by: "probe" }];
    input.childName = "[child]";
    const onMissingTopic = vi.fn();
    const view = reportCardView({ ...input, onMissingTopic });
    expect(view?.placement.clearLine).toBeNull();
    expect(onMissingTopic).toHaveBeenCalledWith(expect.objectContaining({ event: "report_text_missing", key: "where.clearLine" }));
  });

  it("uses the measured level, planned goal and ordered topics", () => {
    const view = reportCardView(testData());
    expect(view?.placement).toMatchObject({
      headline: "Sam starts at Level 6.", level: "Level 6", levelLine: "Level 6 is Grade 6 work.",
      goal: "Grade 7", goalTiming: "Grade 7 is 1 topic away, at Sam's own pace.",
    });
    expect(view?.reach?.heading).toBe("Sam's road to Grade 7: 1 topic.");
    expect(view?.reach?.start).toBe("Workbook 1 starts with adding unlike fractions, topic 4 of 20 in Grade 6.");
    expect(view?.next.plan?.href).toBe("/account/report/test?step=plan#rpt-next");
    expect(view?.included?.items).toHaveLength(4);
  });

  it("shows sample pages from the level the workbooks start in, not the measured or school grade (UNI-428)", () => {
    const titles = (html: string) => [...html.matchAll(/report-v2-sample-title">([^<]+)</g)].map(([, title]) => title);
    const at = (levelName: string) => {
      const input = testData();
      input.planning.workbook1 = { ...input.planning.workbook1!, levelName };
      return titles(renderCard(input));
    };
    for (const [level, pages] of Object.entries(REPORT_SAMPLE_WORKSHEETS)) expect(at(level)).toEqual(pages.map(({ title }) => title));
    expect(at("4")).toEqual(["Long division", "Multiplying 2 digits"]);
    const unplanned = testData();
    unplanned.planning.workbook1 = null;
    expect(titles(renderCard(unplanned))).toEqual(["Adding decimals", "Order of operations"]);
  });

  it("offers both print choices and uses an authenticated report return link on paper", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{ id: "1", prompt: "Write an equivalent fraction", wrote: "1/3", answer: "2/4", right: false, note: null }]]]);
    const view = reportCardView(input);
    const previewPages = ["First topic", "Second topic", "Third topic", "Fourth topic"].map((title, index) => ({
      href: `/api/account/report-preview/fixture/${index}`, title,
    }));
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view: view!, previewPages }));
    expect(html).toContain("Print or save as PDF");
    expect(html).toContain('<button type="button">Report</button>');
    expect(html).toContain('<button type="button">Report with every topic and full results</button>');
    expect(html).toContain("Scan or visit unicalearning.com/account/report/test?step=plan#rpt-next");
    expect(html).toMatch(/<rect x="[^"]+" y="[^"]+" width="[^"]+" height="[^"]+" fill="black"/);
    expect(html).toContain("cal.com/unicalearning/15min</a>");
    expect(html).toMatch(/data-report-print-expand="true"/);
    expect(html.indexOf('id="report-v2-print-topics"')).toBeLessThan(html.indexOf('id="report-v2-full"'));
    expect(html.match(/<img[^>]+\/api\/account\/report-preview\/fixture\//g)).toHaveLength(3);
    expect(html.match(/<img[^>]+\/api\/account\/report-preview\/fixture\/[^>]*>/g)?.filter((tag) => tag.includes('loading="lazy"'))).toEqual([]);
    const noCheckout = reportCardView({ ...input, startPlanHref: null });
    expect(renderToStaticMarkup(createElement(PlacementReportCard, { view: noCheckout! }))).not.toContain("report-v2-print-qr");
  });

  it("shows at-own-pace timing under the goal even when the planner has an estimate", () => {
    const input = testData();
    input.planning.path.months = 1;
    const view = reportCardView(input);
    if (!view) throw new Error("Expected a redesigned report");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    const placement = html.match(/<section id="report-v2-placement"[^]*?<\/section>/)?.[0];
    const road = html.match(/<section[^>]+data-report-section="reach"[^]*?<\/section>/)?.[0];
    expect(placement).toContain('<b class="report-v2-goal">Grade\u00a07</b>');
    expect(placement).toContain("at Sam&#x27;s own pace.");
    expect(placement).not.toContain("In about");
    expect(road).toContain("Sam&#x27;s road to Grade 7");
    expect(road).not.toContain("In about");
  });

  it("uses the displayed road buckets in print and on screen and keeps every continuation topic", () => {
    const input = testData();
    const [start] = input.planning.path.steps[0].topics;
    const mixed = { code: "6-5", title: "Mixed numbers" };
    const order = { code: "6-6", title: "Order of operations" };
    const integers = { code: "7-1", title: "Integers" };
    const ratios = { code: "8-1", title: "Ratios" };
    input.attempt.grade = 8;
    input.schoolGrade = "Grade 8";
    input.planning.path = {
      ...input.planning.path,
      goal: { levelName: "8", label: "Grade 8" },
      steps: [{ name: start.title, topics: [start, mixed] }, { name: order.title, topics: [order] }],
      towardGoal: [
        { levelName: "6", label: "Grade 6", topics: [start, mixed, order] },
        { levelName: "7", label: "Grade 7", topics: [integers] },
      ],
      afterGoal: [{ levelName: "8", label: "Grade 8", topics: [ratios] }],
    };
    const reach = reportCardView(input)?.reach;
    expect(reach?.heading).toBeNull();
    expect(reach?.steps.map(({ topics }) => topics.length)).toEqual([2, 1]);
    expect(reach?.topicGroups).toEqual([
      { label: "Step 1: Adding unlike fractions", topics: [start, mixed] },
      { label: "Step 2: Order of operations", topics: [order] },
      { label: "More before the goal", topics: [integers] },
      { label: "After the goal", topics: [ratios] },
    ]);
    expect(renderCard(input).match(/<h4>After the goal<\/h4><ul><li>Ratios<\/li><\/ul>/g)).toHaveLength(2);
  });

  it.each(["placed", "clear"] as const)("uses the tracked link for the %s report's call", (status) => {
    const input = testData();
    if (status === "clear") input.attempt.result = { ...input.attempt.result, status, workingLevel: null, start: null };
    const view = reportCardView(input);
    if (!view) throw new Error("Expected the report card");
    const href = "/r/call?key=33333333-3333-4333-8333-333333333333";
    const tracked = renderToStaticMarkup(createElement(PlacementReportCard, { view, reportCallHref: href }));
    expect(tracked).toContain(`href="${href}">${view.next.call?.label ?? view.next.clearCall?.label}</a>`);
    const plain = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(plain).toContain(`href="${input.callHref}">${view.next.call?.label ?? view.next.clearCall?.label}</a>`);
  });

  it("only summarizes supported strengths and weak spots and keeps later topics in full results", () => {
    const view = reportCardView(testData());
    expect(view?.found.strong.map(({ id }) => id)).toEqual(["6-1"]);
    expect(view?.found.work.map(({ id, right, asked, caption }) => [id, right, asked, caption]))
      .toEqual([["6-2", 1, 2, "1 of 2 right"], ["6-4", 2, 3, "2 of 3 right"]]);
    expect(view?.full.laterGroups.map(({ title, rows }) => [title, rows.map(({ id }) => id)])).toEqual([["Later in Grade 6", ["6-6"]]]);
    expect(view?.full.groups[0]?.rows.map(({ id }) => id)).toEqual(["6-1", "6-2", "6-3", "6-4"]);
    expect(view?.found.cause).toBe("Likely cause: equivalent fractions.");
    expect(view?.found.alsoPractise).toBeNull();
    expect(renderCard(testData())).not.toContain("quick check</h4>");
  });

  it("groups correct single-question strengths after facts in grade order and keeps the individual results", () => {
    const input = testData();
    const { attempt } = input;
    attempt.levels = [{ levelId: "four", levelName: "4" }, { levelId: "five", levelName: "5" }, ...attempt.levels];
    const topics = [
      ["five", "5-1", "Adding fractions"], ["five", "5-2", "Subtracting fractions"],
      ["four", "4-1", "Multiplying by two digits"], ["five", "5-3", "Dividing fractions"],
      ["four", "4-2", "Dividing by two digits"],
    ] as const;
    for (const [levelId, topicId, title] of topics) {
      attempt.topicTitles = { ...attempt.topicTitles, [topicId]: title };
      attempt.result.topicStates.push({ levelId, topicId, state: "passed-test-questions", verdict: true, answers: [true] });
    }
    attempt.result.topicStates[0].answers = [true];
    attempt.result.topicStates[1].answers = [false];
    const questions = new Map<string, ReportQuestion[]>([["6-2", [
      { id: "miss", prompt: "1/2 = ?/4", wrote: "3", answer: "2", right: false, note: null },
    ]]]);
    attempt.result.facts = {
      rulesVersion: "test", seconds: 60, elapsedMs: 60_000, endedBy: "time",
      operations: [{ op: "+", line: "secure", answered: 1, correct: 1, skipped: 0, medianMs: 1000 }],
      answers: [{ id: "add", factId: "add", op: "+", a: 7, b: 5, answer: 12, response: "12", correct: true, atMs: 1, serverMs: 1, browserMs: 1 }],
    };

    const html = renderCard({ ...input, questions });
    const strengths = html.split('class="report-v2-strong"')[1].split("</ul>")[0];
    expect([...strengths.matchAll(/<h4>([^<]+)/g)].map((match) => match[1]))
      .toEqual(["Addition facts", "Grade 4 quick check", "Grade 5 quick check", "Whole numbers"]);
    expect(strengths).toMatch(/Grade 4 quick check<\/h4><p>.*?2 of 2 right<\/span>\. One question each on 2 topics\./);
    expect(strengths).toMatch(/Grade 5 quick check<\/h4><p>.*?3 of 3 right<\/span>\. One question each on 3 topics\./);
    expect(html).toMatch(/<h4>Equivalent fractions<\/h4><p><span class="report-v2-finding-grade">Grade 6<\/span>.*0 of 1 right.*class="report-v2-miss".*aria-label="1 over 2".* = \?\/4/);
    const full = html.split('data-report-section="full"')[1];
    for (const [, , title] of topics) expect(full).toContain(`<h4>${title}</h4>`);
    expect(full).toMatch(/Later in Grade 6.*Order of operations.*0 of 1 right/);
  });

  it.each([7, 8])("reconciles a Grade %i quick check, lone strength and one-question miss with Full results", (grade) => {
    const input = testData();
    const level = String(grade);
    const lower = String(grade - 1);
    const start = { code: `${level}-5`, title: "Test starting topic", levelId: level, levelName: level, index: 5, total: 20 };
    const answers = [
      { levelId: lower, topicId: `${lower}-1`, title: "Test lone strength", right: true, wrote: "4" },
      { levelId: level, topicId: `${level}-1`, title: "Test first checked topic", right: true, wrote: "4" },
      { levelId: level, topicId: `${level}-2`, title: "Test second checked topic", right: true, wrote: "4" },
      { levelId: level, topicId: start.code, title: start.title, right: false, wrote: "3" },
    ];
    input.schoolGrade = `Grade ${grade}`;
    input.planning.workbook1 = { ...start, stillStarts: false };
    input.attempt = {
      grade, liveLevels: { lower: 3, upper: 8 },
      levels: [lower, level].map((name) => ({ levelId: name, levelName: name })),
      topicTitles: Object.fromEntries(answers.map(({ topicId, title }) => [topicId, title])),
      result: {
        ...input.attempt.result, start: { levelId: level, topicId: start.code }, workingLevel: level, gapTopics: [],
        topicStates: answers.map(({ levelId, topicId, right }) => ({
          levelId, topicId, state: right ? "passed-test-questions" : "not-passed", verdict: right, answers: [right],
        })),
      },
    };
    const questions = answers.map(({ wrote, right }, offset) => ({
      id: String(offset + 1), prompt: `Question ${offset + 1}: 2 + 2`, wrote, answer: "4", right, note: null,
    }));
    input.questions = new Map(answers.map(({ topicId }, index) => [topicId, [questions[index]]]));
    const view = reportCardView(input);
    expect(view?.found.work).toMatchObject([{ id: start.code, right: 0, asked: 1, questions: [questions[3]] }]);
    expect(view?.full.groups.flatMap(({ rows }) => rows.flatMap((row) => row.questions))).toEqual(questions);

    const html = renderCard(input);
    const strengths = html.split('class="report-v2-strong"')[1].split("</ul>")[0];
    expect(strengths).toContain(`Grade ${grade} quick check`);
    expect(strengths).toContain("2 of 2 right");
    expect(strengths).toContain("Test lone strength");
    expect(strengths).not.toContain("Test first checked topic");
    expect(strengths).not.toContain("Test second checked topic");
    const full = html.split('data-report-section="full"')[1];
    for (const { prompt } of questions) expect(full.replace(/<[^>]*>/g, "")).toContain(prompt);
  });

  it("splits a Grade 11 start and the measured Grade 12 work into honest road stretches and later-result groups", () => {
    const input = testData();
    const start = { code: "11-18", title: "Trigonometric functions", levelId: "eleven", levelName: "11", index: 18, total: 20 };
    const later11 = { code: "11-19", title: "Trigonometric identities" };
    const later12 = { code: "12-1", title: "Function composition" };
    input.attempt = {
      grade: 12,
      levels: [{ levelId: "eleven", levelName: "11" }, { levelId: "twelve", levelName: "12" }],
      topicTitles: { [start.code]: start.title, [later11.code]: later11.title, [later12.code]: later12.title },
      result: {
        ...input.attempt.result, start: { levelId: "eleven", topicId: start.code }, workingLevel: "twelve", gapTopics: [],
        topicStates: [
          { levelId: "eleven", topicId: start.code, state: "not-passed", verdict: false, answers: [false] },
          { levelId: "eleven", topicId: later11.code, state: "not-passed", verdict: false, answers: [true, false] },
          { levelId: "twelve", topicId: later12.code, state: "not-passed", verdict: false, answers: [false] },
        ],
      },
    };
    input.schoolGrade = "Grade 12";
    input.planning.workbook1 = { ...start, stillStarts: false };
    input.planning.path = {
      ...input.planning.path, workingGrade: "Grade 12", goal: { levelName: "Calc 1", label: "Calc 1" },
      steps: [{ name: start.title, topics: [start, later11, later12] }], towardGoal: [],
    };

    const view = reportCardView(input);
    expect(view?.placement.level).toBe("Level 11");
    expect(view?.reach?.steps).toEqual([
      { name: start.title, heading: "Step 1", grade: "Grade 11", label: "Grade 11: 2 topics", topics: [start, later11], shown: [start, later11], more: null },
      { name: later12.title, heading: "Step 2", grade: "Grade 12", label: "Grade 12: 1 topic", topics: [later12], shown: [later12], more: null },
    ]);
    expect(view?.reach?.heading).toBe("Sam's road to Calc 1: 3 topics.");
    expect(view?.found.work.map(({ id }) => id)).toEqual([start.code]);
    expect(view?.full.laterGroups.map(({ title, rows }) => [title, rows.map(({ id }) => id)])).toEqual([
      ["Later in Grade 11", [later11.code]],
      ["Later in Grade 12", [later12.code]],
    ]);
    if (!view) throw new Error("Expected a redesigned report");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    const grade11 = html.indexOf("<h3>Later in Grade 11</h3>");
    const grade12 = html.indexOf("<h3>Later in Grade 12</h3>");
    const laterQuestion = html.indexOf(`<h4>${later11.title}</h4>`);
    expect(grade11).toBeGreaterThan(0);
    expect(laterQuestion).toBeGreaterThan(grade11);
    expect(laterQuestion).toBeLessThan(grade12);
  });

  it("marks every section and opener the reading events know, and adds the tracker only when asked", () => {
    const view = reportCardView(testData());
    if (!view) throw new Error("Expected a redesigned report");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    const names = (attribute: string) => [...html.matchAll(new RegExp(`${attribute}="([^"]+)"`, "g"))].map(([, name]) => name);
    expect(new Set(names("data-report-section"))).toEqual(new Set(REPORT_SECTIONS));
    expect(names("data-report-open").length).toBeGreaterThan(0);
    for (const name of names("data-report-open")) expect(REPORT_OPENERS).toContain(name);
    expect(html).not.toContain("<span hidden");
    const tracked = renderToStaticMarkup(createElement(PlacementReportCard, { view, reading: { status: "placed" } }));
    expect(tracked).toContain("<span hidden=\"\"></span></article>");
  });

  it("places fact rows by their facts line, not by the count right", () => {
    const input = testData();
    const lines = [["+", "secure", 9, 10], ["-", "slow", 10, 10], ["×", "slow", 10, 10], ["÷", "not-enough-answers", 1, 1]] as const;
    const answer = (op: "+" | "-" | "×" | "÷", i: number, correct: boolean) => (
      { factId: `${op}${i}`, op, a: 2, b: 3, answer: 5, response: correct ? "5" : "4", correct, atMs: i, serverMs: 1, browserMs: 1 }
    );
    input.attempt.result.facts = {
      rulesVersion: "test", seconds: 60, elapsedMs: 60000, endedBy: "clock",
      operations: lines.map(([op, line, correct, answered]) => ({ op, line, answered, correct, skipped: 0, medianMs: 1000 })),
      answers: lines.flatMap(([op, , correct, answered]) => Array.from({ length: answered }, (_, i) => answer(op, i, i < correct))),
    } as never;
    const view = reportCardView(input);
    expect(view?.found.strong.map(({ id }) => id)).toEqual(["addition", "6-1"]);
    expect(view?.found.work.filter(({ id }) => id.length > 3).map(({ id, note }) => [id, note]))
      .toEqual([["subtraction", null], ["multiplication", "A little slower than adding and subtracting."]]);
    const summarised = [...(view?.found.strong ?? []), ...(view?.found.work ?? [])].map(({ id }) => id);
    expect(summarised).not.toContain("division");
    expect(view?.full.groups.find(({ id }) => id === "facts")?.rows.map(({ id }) => id)).toContain("division");
  });

  it.each(["secure", "slow", "gaps", "not-enough-answers"] as const)("discloses only stored multiplication examples for a visible %s facts row", (line) => {
    const input = testData();
    const missed = line === "gaps";
    input.attempt.result.facts = {
      rulesVersion: "test", seconds: 60, elapsedMs: 60_000, endedBy: "time",
      operations: [
        { op: "×", line, answered: 2, correct: missed ? 1 : 2, skipped: 0, medianMs: 1000 },
        { op: "+", line: "secure", answered: 1, correct: 1, skipped: 0, medianMs: 1000 },
      ],
      answers: [
        { id: "mul-72", factId: "mul-72", op: "×", a: 8, b: 9, answer: 72, response: "72", correct: true, atMs: 1, serverMs: 1, browserMs: 1 },
        { id: "mul-54", factId: "mul-54", op: "×", a: 9, b: 6, answer: 54, response: missed ? "56" : "54", correct: !missed, atMs: 2, serverMs: 1, browserMs: 1 },
        { id: "add-12", factId: "add-12", op: "+", a: 7, b: 5, answer: 12, response: "12", correct: true, atMs: 3, serverMs: 1, browserMs: 1 },
      ],
    };
    const html = renderCard(input);
    const disclosures = [...html.matchAll(/<details class="report-v2-fact-examples"[^>]*>(.*?)<\/details>/g)].map((match) => match[1]);
    if (line === "not-enough-answers") {
      expect(disclosures).toEqual([]);
      return;
    }
    expect(disclosures).toHaveLength(1);
    expect(disclosures[0]).toContain("<summary>See questions for multiplication facts</summary>");
    expect(disclosures[0]).toContain("8 × 9");
    expect(disclosures[0]).toContain("72 <span>(Right)</span>");
    expect(disclosures[0]).toContain("9 × 6");
    expect(disclosures[0]).toContain(missed ? "56 <span>(Incorrect)</span>" : "54 <span>(Right)</span>");
    expect(disclosures[0]).not.toContain("7 + 5");
  });

  it("names at most two gaps in the cause line", () => {
    const input = testData();
    input.attempt.result.gapTopics = ["6-1", "6-2", "6-3"].map((topicId) => (
      { levelId: "six", topicId, source: "builds-on" as const, explains: { levelId: "six", topicId: "6-4" } }
    ));
    expect(reportCardView(input)?.found.cause).toMatch(/^Likely causes: /);
    expect(reportCardView(input)?.found.cause).not.toContain("found no gaps");
  });

  it.each([
    [7, "Sam's school grade, and the goal"],
    [6, "The goal, ahead of Sam's school grade"],
    [5, "The goal, ahead of Sam's school grade"],
  ])("says whether the goal is a Grade %i child's own school grade or ahead of it", (grade, line) => {
    const input = testData();
    input.attempt.grade = grade;
    input.schoolGrade = `Grade ${grade}`;
    const view = reportCardView(input);
    expect(view?.reach?.goalCard).toMatchObject({ grade: "Grade 7", lines: [line, view?.reach?.afterGoal] });
    expect(renderCard(input)).toContain(`<h4>Grade 7</h4><ul><li>${line.replace("'", "&#x27;")}</li>`);
  });

  it("shows up to five topics in a step and counts the rest, with every topic still listed below", () => {
    const stepTopics = (count: number) => {
      const input = testData();
      const topics = Array.from({ length: count }, (_, i) => ({ code: `6-${i + 4}`, title: `Topic ${i + 1}` }));
      input.planning.path.steps = [{ name: "Topic 1", topics }];
      return { view: reportCardView(input), html: renderCard(input) };
    };
    expect(stepTopics(5).view?.reach?.steps[0]).toMatchObject({ shown: { length: 5 }, more: null });
    const { view, html } = stepTopics(7);
    expect(view?.reach?.steps[0].shown.map(({ title }) => title)).toEqual(["Topic 1", "Topic 2", "Topic 3", "Topic 4"]);
    expect(html).toContain('<li class="report-v2-road-more">And 3 more</li>');
    for (let i = 5; i <= 7; i++) expect(html).toContain(`<li>Topic ${i}</li>`);
  });

  it.each(["1/2 + 1/3", " 1/2\n+1/3"])("keeps the prompt formatting, submitted answer and correct answer in the full results (%j)", (prompt) => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "recorded", prompt, wrote: "2/5", answer: "5/6", right: false, note: null,
    }]]]);
    const html = renderCard(input);
    expect(html).toContain('<table class="report-v2-result-table" role="table" aria-label="Equivalent fractions">');
    expect(html).toContain("Sam&#x27;s answer</th>");
    const row = /<tr role="row" data-right="false">([\s\S]*?)<\/tr>/.exec(html)?.[1];
    const values = row?.replace(/<span class="report-v2-result-label"[^>]*>[^<]*<\/span>/g, "");
    expect(values?.replace(/<[^>]*>/g, "")).toBe(`${prompt.replaceAll("/", "")}25Incorrect56`);
    for (const label of ["1 over 2", "1 over 3", "2 over 5", "5 over 6"]) expect(row).toContain(`aria-label="${label}"`);
  });

  it("keeps column headers and local answer labels when Full Results rows stack on mobile", () => {
    const input = testData();
    input.questions = new Map([["6-2", [
      { id: "mixed-bad", prompt: "2x/7 + 3x/7", wrote: "2, 4", answer: "5/7x", right: false, note: null },
      { id: "plain-right", prompt: "Count the sides", wrote: "6", answer: "6", right: true, note: null },
    ]]]);
    const html = renderCard(input);
    const table = /<table[^>]*aria-label="Equivalent fractions"[^>]*>[\s\S]*?<\/table>/.exec(html)?.[0];
    expect(table).toBeDefined();
    expect(table).toContain('role="table"');
    expect(table?.match(/<th role="columnheader" scope="col">/g)).toHaveLength(4);
    const rows = [...(table?.matchAll(/<tr[^>]* data-right="(true|false)">([\s\S]*?)<\/tr>/g) ?? [])];
    expect(rows.map(([, right]) => right)).toEqual(["false", "true"]);
    const label = (name: string) => '<span class="report-v2-result-label" aria-hidden="true">' + name + "</span>";
    for (const [, , row] of rows) {
      expect(row.match(/role="cell"/g)).toHaveLength(4);
      expect(row).toContain(label("Question"));
      expect(row).toContain(label("Sam&#x27;s answer"));
    }
    expect(rows[0][2]).toContain(label("Answer"));
    expect(rows[0][2]).toContain("2, 4");
    expect(rows[0][2]).toContain(">Incorrect</td>");
    expect(rows[1][2]).toContain(">Right</td>");
    expect(rows[1][2]).not.toContain(label("Answer"));
    const missed = html.split('class="report-v2-miss"')[1]?.split("</li>")[0];
    expect(missed).toContain('class="report-v2-miss-wrote">Sam wrote <b>2, 4</b>');
    expect(missed).toContain('class="report-v2-miss-answer">Answer <b>');
    expect(missed).not.toContain("Count the sides");
    expect(missed).not.toContain("report-v2-result-label");
    expect(html).not.toContain("report-v2-missed-example");

    input.questions = new Map([["6-2", [1, 2, 3, 4].map((n) => (
      { id: `miss-${n}`, prompt: `${n} + 1`, wrote: "9", answer: String(n + 1), right: false, note: null }
    ))]]);
    const examples = renderCard(input).split('class="report-v2-missed-example"');
    expect(examples).toHaveLength(5);
    expect(examples[1]).toContain("<strong>Question</strong>");
    expect(examples[1]).toContain("<strong>Sam wrote</strong> 9 <span>(Incorrect)</span>");
    expect(examples[1]).toContain("<strong>Answer</strong>");
  });

  it("typesets radicals and powers in both missed examples and full results", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "recorded", prompt: "Simplify sqrt((-2)^2) =□.", wrote: "2 x^2-3 x y", answer: "sqrt(4)", right: false, note: "Check x^2.",
    }]]]);
    const html = renderCard(input);
    expect(html).toContain('class="report-v2-miss-prompt"');
    expect(html).toContain('class="report-v2-result-prompt"');
    expect(html).not.toMatch(/sqrt\(|\^/);
    expect(html).toContain('class="placement-radicand" aria-hidden="true">(−2)²</span></span> = □.');
    expect(html).toContain('class="placement-expression" data-typeset="true">2x² − 3xy</span>');
    expect(html).toContain('class="placement-radicand" aria-hidden="true">4</span>');
    expect(html).toContain('class="placement-expression" data-typeset="true">x².</span>');
  });

  it("keeps the authored separator between the solid's dimensions in both report sections", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "slant", prompt: "Right sq. pyr., s=8 h=3: slant ht=□", wrote: "4", answer: "5", right: false, note: null,
    }]]]);
    const html = renderCard(input);
    expect(html.match(/s=8 h=3/g)).toHaveLength(2);
    expect(html).not.toContain("s=8h=3");
  });

  it("spaces operators and stacks fractions in report prompts and answer echoes", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "vertex", prompt: "Vertex of y=x^2/2-x+3/2=□", wrote: "y=2x+2, y=-x-1", answer: "2×3<8>5", right: false, note: null,
    }]]]);
    const html = renderCard(input);
    expect(html).toContain('aria-label="x squared over 2"');
    expect(html).toContain('aria-label="3 over 2"');
    expect(html).toContain('<span aria-hidden="true">x²</span><span aria-hidden="true">2</span>');
    expect(html).toContain("y = 2x + 2");
    expect(html).toContain("y = −x − 1");
    expect(html).toContain("2 × 3 &lt; 8 &gt; 5");
  });

  it.each([
    { prompt: "(x + 3)/3", key: "1/3x+1", fractions: [["1", "3", "x"]] },
    { prompt: "5a/2 - a/3 + 2a/3", key: "17/6a", fractions: [["17", "6", "a"]] },
    { prompt: "4a - a/2 + 3b - b/3", key: "7/2a+8/3b", fractions: [["7", "2", "a"], ["8", "3", "b"]] },
    { prompt: "(3 - x^2)/6", key: "-1/6x^2+1/2", fractions: [["1", "6", "x²"]] },
    { prompt: "(-1/2a^2q^2)^2", key: "1/4a^4q^4", fractions: [["1", "4", "a⁴q⁴"]], shape: "alg.power-monomials" },
    { prompt: "(-2/3x)^3", key: "-8/27x^3", fractions: [["8", "27", "x³"]], shape: "alg.power-monomials" },
  ])("keeps variables outside the fractional coefficient in $key in both report sections", ({ prompt, key, fractions, shape = "alg.collect-terms" }) => {
    const limits = shape === "alg.collect-terms" ? { expressions: [prompt] } : { products: [prompt] };
    const result = checkedRow({
      id: "polynomial", shape, limits, form: "collected_polynomial",
    }, SHAPES);
    if (!result.ok) throw new Error(result.problem);
    const [question] = result.questions;
    expect(question.boxes).toEqual([key]);

    const input = testData();
    input.questions = new Map([["6-2", [{
      id: question.id, prompt: question.prompt, wrote: "0", answer: question.boxes[0], right: false, note: null,
    }]]]);
    const html = renderCard(input);
    for (const [numerator, denominator, variables] of fractions) {
      const signedWrapperEnd = key.startsWith("-") ? "</span>" : "";
      const printed = `aria-label="${numerator} over ${denominator}"><span aria-hidden="true">${numerator}</span><span aria-hidden="true">${denominator}</span></span>${signedWrapperEnd}${variables}`;
      expect(html.split(printed)).toHaveLength(3);
    }
    if (key.startsWith("-")) {
      expect(html.split('data-typeset="true"><span class="placement-signed-fraction">−<span class="placement-fraction"')).toHaveLength(3);
    }
  });

  it("hides printed answer slots in both report sections and keeps a missing operand", () => {
    const input = testData();
    input.questions = new Map([["6-2", [
      { id: "algebra", prompt: "(z + 4)^3=□", wrote: "0", answer: "z^3+12z^2+48z+64", right: false, note: null },
      { id: "missing", prompt: "□ + 1/5 = 2/5", wrote: "0", answer: "1/5", right: false, note: null },
      { id: "denominator", prompt: "1/2 = 3/□", wrote: "0", answer: "6", right: false, note: null },
    ]]]);
    const html = renderCard(input);
    expect(html).toContain("report-v2-questions");
    expect(html).toContain("report-v2-result-prompt");
    expect(html.split("(z + 4)³</span>")).toHaveLength(4);
    expect(html.match(/□/g)).toHaveLength(4);
  });

  it("keeps grouped and variable denominators distinct from fractional coefficients in the report", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "groups", prompt: "Simplify.\n(x + 1)/(3x)", wrote: "1/3(x + 1)", answer: "x + 36/x", right: false, note: null,
    }]]]);
    const html = renderCard(input);
    expect(html.split('<span aria-hidden="true">x + 1</span><span aria-hidden="true">3x</span>')).toHaveLength(3);
    expect(html.split('<span aria-hidden="true">1</span><span aria-hidden="true">3</span></span>(x + 1)')).toHaveLength(3);
    expect(html.split('<span aria-hidden="true">36</span><span aria-hidden="true">x</span>')).toHaveLength(3);
  });

  it("places the named cause below the work rows and keeps the no-gap state neutral", () => {
    const input = testData();
    const html = renderCard(input);
    const callout = html.indexOf('<p class="report-v2-cause" data-evidence="true">');
    expect(callout).toBeGreaterThan(html.indexOf("What Sam needs to work on"));
    expect(html.slice(callout)).toContain("<strong>Likely cause:</strong> equivalent fractions.");
    input.attempt.result.gapTopics = [];
    const noGapHtml = renderCard(input);
    expect(noGapHtml).toContain('<p class="report-v2-cause" data-evidence="false"><span>The test checked the skills under');
    expect(noGapHtml).not.toContain("Likely cause:");
  });

  it("sends a Grade 12 child placed behind to the plain road line, with no missing text", () => {
    const input = testData();
    const missing = vi.fn();
    input.onMissingTopic = missing;
    input.attempt.grade = 12;
    input.schoolGrade = "Grade 12";
    input.attempt.levels = [{ levelId: "six", levelName: "6" }];
    expect(reportCardView(input)?.reach?.afterGoal).toBe("Keep getting ahead, at Sam's own pace.");
    expect(missing).not.toHaveBeenCalled();
  });

  it("keeps the unverified cause and missing plan wording honest", () => {
    const input = testData();
    input.attempt.result.gapTopics = [];
    expect(reportCardView(input)?.found.cause).toBe("The test checked the skills under adding unlike fractions and found no gaps there.");
    input.attempt.result.rootCauseStatus = "not-checked";
    input.planning.path.months = null;
    input.planning.path.steps = [];
    expect(reportCardView(input)).toMatchObject({
      found: { cause: null, alsoPractise: null },
      placement: { goalTiming: "Sam works toward Grade 7 at their own pace." },
      reach: { heading: null },
    });
    expect(renderCard(input)).not.toContain("report-v2-cause");
  });

  it.each([["a missing grade", "11", []], ["grades the steps leave out", null, [{ levelName: "11", label: "Grade 11", topics: [{ code: "11-1", title: "Functions" }] }]]] as const)(
    "gives no topic count for the goal when the road has %s", (_, stopsAt, missing) => {
      const input = testData();
      input.attempt.grade = 12;
      input.planning.path = {
        ...input.planning.path, stopsAt, goal: { label: "Grade 12", levelName: "12" },
        towardGoal: [...input.planning.path.towardGoal, ...missing],
      };
      const view = reportCardView(input);
      expect(view).toMatchObject({
        placement: { goalTiming: "Sam works toward Grade 12 at their own pace." }, reach: { heading: null },
      });
      expect(view?.reach?.steps).toHaveLength(1);
    });

  it("gives no topic count when the kept Workbook 1 start is already past the goal", () => {
    const input = testData();
    const start = { code: "7-19", title: "Two-step equations", levelId: "seven", levelName: "7", index: 19, total: 20 };
    input.attempt.grade = 5;
    input.attempt.levels = [{ levelId: "six", levelName: "5" }];
    input.planning.workbook1 = { ...start, stillStarts: true };
    input.planning.path = reportPath({
      workingLevelName: "5", schoolGrade: 5, start, showProjection: true,
      topicsByLevel: new Map([["7", [start, { code: "7-20", title: "Equations review" }]]]),
    });
    expect(reportCardView(input)).toMatchObject({
      placement: { goal: "Grade 6", goalTiming: "Sam works toward Grade 6 at their own pace." }, reach: { heading: null },
    });
  });

  it("keeps the school grade in the header and uses the measured work grade with no plan", () => {
    const input = testData();
    const report = reportCardView({
      ...input, schoolGrade: "Grade 7", planning: undefined, attempt: { ...input.attempt, grade: 7 },
    });
    expect(report).toMatchObject({
      schoolGrade: "School grade: Grade 7, British Columbia",
      placement: { headline: "Sam starts at Level 6.", levelLine: "Level 6 is Grade 6 work.", goalTiming: "Sam works toward Grade 7 at their own pace." },
      reach: null,
    });
  });

  it("gives a behind child their school grade as the goal, using Quebec labels", () => {
    const input = testData();
    input.attempt.grade = 7;
    input.subdivision = "QC";
    input.schoolGrade = schoolGradeLabel(7, "QC");
    input.planning.path.goal = { label: "Grade 7", levelName: "7" };
    expect(reportCardView(input)).toMatchObject({
      placement: {
        levelLine: "Level 6 is Grade 6 work.",
        goal: "Secondary 1",
        goalTiming: "Secondary 1 is 1 topic away, at Sam's own pace.",
      },
      reach: {
        afterGoal: "Then keep going through Secondary 2, at Sam's own pace.",
      },
    });
  });

  it.each([
    [5, "Grade 5"],
    [4, "Grade 4"],
  ])("shows the next grade as the goal when ahead of grade %i", (grade, schoolGrade) => {
    const input = testData();
    input.attempt.grade = grade;
    input.schoolGrade = schoolGrade;
    expect(reportCardView(input)?.placement).toMatchObject({ levelLine: "Level 6 is Grade 6 work.", goal: "Grade 7" });
  });

  it("uses Calc names for placement and goals", () => {
    const input = testData();
    input.attempt.levels = [{ levelId: "six", levelName: "Calc 1" }];
    input.planning.path.goal = { label: "Calc 2", levelName: "Calc 2" };
    expect(reportCardView(input)).toMatchObject({
      placement: { level: "Calc 1", levelLine: "Calc 1 is ahead of Sam's grade at school.", goal: "Calc 2", goalTiming: "Calc 2 is 1 topic away, at Sam's own pace." },
    });
  });

  it("shows an early sign and the existing-start line while keeping the measured level", () => {
    const input = testData();
    input.attempt.result.status = "early-sign";
    if (!input.planning.workbook1) throw new Error("Expected the synthetic start");
    input.planning.workbook1.stillStarts = true;
    expect(reportCardView(input)).toMatchObject({
      placement: { level: "Level 6" },
      reach: { start: "Workbook 1 still starts with adding unlike fractions." },
    });
  });

  it.each(["existing", "v2-book"] as const)("keeps results and goal without a purchase or path for %s", (enrolment) => {
    const input = testData();
    input.attempt.result.status = "early-sign";
    input.planning = { ...input.planning, enrolment, workbook1: null };
    const view = reportCardView(input);
    expect(view).toMatchObject({
      placement: { goal: "Grade 7", goalTiming: "Sam works toward Grade 7 at their own pace." },
      found: { cause: "Likely cause: equivalent fractions.", alsoPractise: null },
      next: { plan: null, call: null, dashboard: { label: "Continue in Sam's dashboard" } },
      reach: null, included: null,
    });
    expect(view?.found.work[0]).toMatchObject({ right: 1, asked: 2 });
    expect(view?.full.groups.length).toBeGreaterThan(0);
  });

  it.each([["none", "12", false], ["existing", "Calc 2", false], ["v2-book", "Calc 2", true]] as const)(
    "keeps the Clear call for %s with top level %s and dashboard visibility %s", (enrolment, top, showDashboard) => {
      const input = testData();
      input.attempt.result = { ...input.attempt.result, status: "clear", workingLevel: null, start: null };
      input.attempt.levels = [...input.attempt.levels, { levelId: "top", levelName: top }];
      input.attempt.result.levels = [{ levelId: "top", passed: true, by: "probe" }];
      input.planning.enrolment = enrolment;
      const view = reportCardView(input);
      expect(view).toMatchObject({
        placement: { headline: `Passed ${top === "12" ? "Level 12" : top}.`, levelLine: null, goalTiming: null, goalLine: null, clearLine: "Sam passed the highest level checked in this test.", goal: null },
        next: { plan: null, call: null, clearCall: { label: "Book a call" } },
        reach: null, included: null,
      });
      expect(Boolean(view?.next.dashboard)).toBe(showDashboard);
    },
  );

  it("prints a Clear report, which has no road and no included section", () => {
    const input = testData();
    input.attempt.result = { ...input.attempt.result, status: "clear", workingLevel: null, start: null };
    input.attempt.levels = [...input.attempt.levels, { levelId: "top", levelName: "12" }];
    input.planning.enrolment = "none";
    const view = reportCardView(input);
    expect(view?.reach).toBeNull();
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view: view!, previewPages: [{ href: "/api/account/report-preview/fixture/0", title: "First topic" }] }));
    expect(html).toContain("Print or save as PDF");
    expect(html).not.toContain("report-v2-print-topics");
    expect(html).not.toContain("report-v2-print-pages");
  });

  it("reads wrong answers and their known-mistake notes using the pinned answer key", () => {
    const questions = reportQuestions({
      versions: [],
      ladder: [{ id: "six", name: "6", groups: [{ id: "g1", topics: [{
        id: "6-4", key: true, tested: true, buildsOn: [], questions: [{ id: "q1", prompt: "1/4 + 1/6" }],
      }] }] }],
      answers: { q1: { levelId: "six", topicId: "6-4", form: "fraction", boxes: ["5", "12"], lowestTerms: true } },
    }, [{ position: 0, levelId: "six", topicId: "6-4", questionId: "q1", right: false, boxes: ["2", "10"],
      timeMs: 5000, awayCount: 0, awayMs: 0, answeredAt: "2026-12-05T20:00:00Z" }]);
    const view = reportCardView({ ...testData(), questions });
    expect(view?.found.work.find((row) => row.id === "6-4")).toMatchObject({
      note: "Added the tops and the bottoms.",
      questions: [{ wrote: "2/10", answer: "5/12", note: "2/10 is what you get by adding the tops and the bottoms separately." }],
    });
  });
});
