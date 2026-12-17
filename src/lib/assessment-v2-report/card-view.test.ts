import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlacementReportCard } from "@/components/report-v2-card";
import { REPORT_SAMPLE_WORKSHEETS } from "@/lib/report-sample-worksheets";
import { REPORT_OPENERS, REPORT_SECTIONS } from "@/lib/report-reading";
import { checkedRow } from "@/lib/workbook-v2/bank/test-rows";
import { SHAPES } from "@/lib/workbook-v2/shapes";
import { describe, expect, it, vi } from "vitest";
import { pausedReportCard, reportCardView, schoolGradeLabel } from "./card-view";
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
    expect([...html.matchAll(/20 topics · Workbooks (\d+ to \d+)/g)].map((match) => match[1]))
      .toEqual(["1 to 5", "6 to 10", "11 to 15", "16 to 20"]);
    expect(html).toMatch(/Order of operations with fractions and decimals.*Goal: Grade 7.*Grade 7<\/strong>.*and up/);
    expect(html).toContain("Then keep going through Grade 8, at Robin&#x27;s own pace.");
    expect(html).toContain("Robin reaches Grade 7 after about Workbook 20, if each topic is mastered the first time. When a topic needs more practice, the next workbook gives it.");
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
    expect(html).toContain("12 topics · Workbooks 1 to 3");
    expect(html).toContain("20 topics · Workbooks 4 to 8");
    expect(html).toContain("Ava reaches Grade 6 after about Workbook 8");
  });

  it("describes a remaining topic when starting later than an approved summary", () => {
    const html = renderCard(catchUpInput(6, 4, 18));
    const firstStretch = html.split('class="report-v2-catch-up-text"')[1].split("</div>")[0];
    expect(firstStretch).toContain("from topic 18 of 20");
    expect(firstStretch).toContain("Simplifying fractions in one step");
    expect(firstStretch).not.toContain("Multiplying and dividing");
  });

  it("starts each grade in a new workbook, since a workbook holds one level", () => {
    const html = renderCard(catchUpInput(7, 5, 20));
    expect(html).toContain("1 topic · Workbook 1<");
    expect(html).toContain("20 topics · Workbooks 2 to 6");
    expect(html).toContain("Ava reaches Grade 7 after about Workbook 6");
  });

  it("uses each grade's pace when a stretch crosses into Grade 7", () => {
    const html = renderCard(catchUpInput(8, 6, 1));
    expect(html).toContain("20 topics · Workbooks 1 to 5");
    expect(html).toContain("20 topics · Workbooks 6 to 11");
    expect(html).toContain("Ava reaches Grade 8 after about Workbook 11");
  });

  it.each([6, 7])("keeps the original topic road for a Level 6 start in Grade %i", (grade) => {
    const html = renderCard(catchUpInput(grade, 6, 4));
    expect(html).toContain("Ava&#x27;s road to Grade 7: 17 topics.");
    expect(html).toContain("Adding fractions and mixed numbers");
    expect(html).not.toContain("What Workbook 1 covers");
  });
});

/** A made-up child with Levels 2 to 8: the level the test measured and the topic it starts the child at. */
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

// Decision 2026-12-17: one level on the report, the one the child starts in, with nothing extra for Level 2.
describe("the level the child starts in", () => {
  it("is the only level on the report, and the goal is the school grade for a child one grade behind", () => {
    const input = startInput(3, "3", "2-20");
    const view = reportCardView(input);
    expect(view?.placement).toMatchObject({ label: "Starts at", level: "Level 2", subline: "Grade 2 work", goal: "Grade 3", timing: "At their own pace" });
    expect(view?.reach).toMatchObject({
      heading: "Leah's road to Grade 3: 1 topic.", catchUp: null,
      start: "Workbook 1 starts with borrowing across a zero, topic 20 of 20 in Grade 2.",
      continuation: [{ grade: "Grade 3", relation: "school", size: 20 }, { grade: "Grade 4", relation: "ahead", size: 20 }],
    });
    expect(view?.reach?.steps.map(({ grade, size }) => [grade, size])).toEqual([["Grade 2", 1]]);
    const where = sectionOf(renderCard(input), "placement").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
    expect(where).toContain("Starts at Level 2 Grade 2 work Goal Grade 3 At their own pace");
    expect(where).not.toMatch(/(Level|Grade) [4-9]|Level 3|Grade 3 work|builds/);
  });

  it.each([
    // school grade, measured, start, level, goal, the road's grades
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
    expect(view?.placement).toMatchObject({ level: `Level ${level}`, subline: `Grade ${level} work`, goal });
    expect(view?.reach?.catchUp).toBeNull();
    expect([...new Set(view?.reach?.steps.map((step) => step.grade))]).toEqual(road);
  });

  it.each([
    [5, "3", "2-20", "Grade 5", ["Grade 2", "Grade 3", "Grade 4"], "1 topic · Workbook 1<"],
    [4, "3", "2-11", "Grade 4", ["Grade 2", "Grade 3"], "10 topics · Workbooks 1 to 3"],
    [5, "4", "3-20", "Grade 5", ["Grade 3", "Grade 4"], "1 topic · Workbook 1<"],
  ] as const)("shows one step per grade up to the school grade when the start is more than one grade below: Grade %i, measured Level %s, start %s", (grade, measured, code, goal, grades, first) => {
    const input = startInput(grade, measured, code);
    const view = reportCardView(input);
    expect(view?.placement.goal).toBe(goal);
    expect(view?.reach?.catchUp?.grades.map(({ label }) => label)).toEqual(grades);
    expect(renderCard(input)).toContain(first);
  });

  // Decision 2026-12-12: a report where no workbook can be ordered yet reads like every other report.
  it.each([["3", "2-20", 3], ["2", "2-1", 3], ["3", "2-20", 5]] as const)("offers the plan in the same words as any other report (measured %s, start %s, Grade %s)", (measured, code, grade) => {
    const low = startInput(grade, measured, code), usual = startInput(grade, "3", "3-9");
    expect(reportCardView(low)?.next).toEqual(reportCardView(usual)?.next);
    expect(reportCardView(low)?.next).toMatchObject({ heading: "Ready to start Leah's learning program?", startLabel: "Start Leah's Plan" });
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

// Decision 2026-12-17: one topic is the same length before and after the goal.
describe("the road to scale", () => {
  const columns = (html: string) => /--road-columns:([^;"]*)/.exec(html)?.[1];

  it.each([["4-20", 1, true], ["4-18", 3, true], ["4-11", 10, true], ["4-1", 20, false]] as const)("sizes the road from %s by its %i topics", (code, topics, short) => {
    const html = renderCard(startInput(4, "4", code));
    expect(columns(html)).toBe(`minmax(6rem, ${topics}fr) minmax(6rem, 20fr) minmax(6rem, 20fr)`);
    expect(html.includes("data-short")).toBe(short);
  });

  it("gives a grade below the school grade the 72 px minimum", () => {
    expect(columns(renderCard(startInput(3, "3", "2-20")))).toBe("minmax(4.5rem, 1fr) minmax(6rem, 20fr) minmax(6rem, 20fr)");
  });

  it("keeps the scale and leaves the width empty when no later grade can be drawn", () => {
    const html = renderCard(startInput(7, "7", "7-20"));
    expect(columns(html)).toBe("minmax(6rem, 1fr) minmax(6rem, 20fr)");
    expect(html).not.toContain("report-v2-road-continuation");
  });

  it("adds later grades the test pinned, and changes nothing else on the report", () => {
    const input = startInput(3, "3", "3-11");
    const only3 = { ...input.planning.path, afterGoal: [], stopsAt: "4" };
    input.planning.path = only3;
    const without = reportCardView(input);
    const grades = [level3, level4, level5, level6].map(({ unicaLevel, topics }) => ({ levelName: unicaLevel, topics }));
    const within = reportCardView({ ...input, testedGrades: grades });
    if (!without?.reach || !within?.reach) throw new Error("Expected both roads");
    expect(without.reach.continuation).toEqual([]);
    expect(within.reach.continuation.map(({ grade, size }) => [grade, size])).toEqual([["Grade 4", 20], ["Grade 5", 20]]);
    expect({ ...within, reach: { ...within.reach, continuation: [] } }).toEqual(without);
    // The phone road stays as it is: its styles hide what only the test knows.
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view: within }));
    expect(html.match(/report-v2-road-(continuation|after)"[^>]*data-from-test="true"/g)).toHaveLength(3);
    expect(renderCard(startInput(3, "3", "3-11"))).not.toContain("data-from-test");
    expect(input.planning.path).toBe(only3);
  });

  it("does not jump over a grade the test did not pin", () => {
    const input = startInput(3, "3", "3-11");
    input.planning.path = { ...input.planning.path, afterGoal: [], stopsAt: "4" };
    expect(reportCardView({ ...input, testedGrades: [level3, level5].map(({ unicaLevel, topics }) => ({ levelName: unicaLevel, topics })) })?.reach?.continuation).toEqual([]);
  });

  it("stops before a later grade whose topics were only partly read", () => {
    const input = startInput(3, "3", "3-9");
    const after = input.planning.path.afterGoal.find(({ levelName }) => levelName === "5");
    if (!after) throw new Error("Expected Grade 5 after the goal");
    after.topics = after.topics.filter((_, index) => index !== 4);
    expect(reportCardView(input)?.reach?.continuation.map(({ grade }) => grade)).toEqual(["Grade 4"]);
  });

  it("numbers the road and the topic names alike, and keeps each name's grade and count", () => {
    const html = renderCard(startInput(4, "4", "4-11"));
    const numbers = (part: string) => [...part.matchAll(/report-v2-road-(?:point|step-number)"[^>]*>(\d)</g)].map(([, number]) => number);
    expect(numbers(html.split("report-v2-road-rail")[1].split("<ol")[0])).toEqual(["1", "2", "3"]);
    expect(html).toContain("Grade 4 · 3 topics");
  });
});

describe("Likely cause for a Level 2 start", () => {
  it("names the gap underneath at the top of needs-work, with the Workbook 1 line", () => {
    const input = startInput(3, "3", "2-18");
    input.attempt.result.gapTopics = [gap("2-14", "2-18")];
    const view = reportCardView(input);
    expect(view?.found).toMatchObject({
      cause: "Likely cause: subtracting two-digit numbers with borrowing.", causeHasGap: true,
      causeDetail: "Workbook 1 practises this from the first pages, inside subtracting three-digit numbers, one borrow.",
    });
    expect(sectionOf(renderCard(input), "found")).toContain("<strong>Likely cause:</strong>");
  });

  it("names two gaps the same way", () => {
    const input = startInput(3, "3", "2-16");
    input.attempt.result.gapTopics = [gap("2-6", "2-16"), gap("2-14", "2-16")];
    expect(reportCardView(input)?.found.cause).toMatch(/^Likely causes: adding two-digit numbers with a carry and subtracting two-digit numbers with borrowing\.$/);
    expect(reportCardView(input)?.found.causeDetail).toContain("Workbook 1 practises these from the first pages");
  });

  it("is not shown when the test found no gap underneath", () => {
    expect(renderCard(startInput(3, "3", "2-20"))).not.toContain("Likely cause");
  });
});

describe("at-grade report view", () => {
  it.each([
    [2, "placed", null],
    [2, "early-sign", "Workbook 1 starts with a quick review of the foundations to make sure they're solid."],
    [3, "placed", null],
    [3, "early-sign", "Workbook 1 starts with a quick review of the foundations to make sure they're solid."],
  ] as const)("uses the usual three lines at the first Level %i topic (%s)", (level, status, foundations) => {
    const input = startInput(5, String(level), `${level}-1`);
    input.attempt.liveLevels = { lower: level, upper: 8 };
    input.attempt.result.status = status;
    const view = reportCardView(input);
    expect(view?.placement).toMatchObject({
      label: "Starts at", level: `Level ${level}`, subline: `Grade ${level} work`, earlySign: null, foundations,
    });
    expect(sectionOf(renderCard(input), "placement")).not.toMatch(/where Leah starts|is in Grade 5 at school|The assessment suggests|question limit/);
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
    expect(html).toContain(">Test recommendation</h3>");
    expect(html).toContain("The test recommends Level 3, Topic 1, the first available topic.");
    expect(html).toContain("Workbook 1 still starts with adding unlike fractions.");
    expect(html).not.toContain("Sam starts at Level 3");
  });

  it("explains an early result without a workbook plan or a workbook promise", () => {
    const input = testData();
    const view = reportCardView({
      ...input, planning: undefined, attempt: {
        ...input.attempt, questionLimit: 37, result: { ...input.attempt.result, status: "early-sign" },
      },
    });
    expect(view?.placement.earlySign).toBe("The test reached its 37-question limit before it checked every topic.");
    expect(view?.placement.foundations).toBeNull();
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
      label: "Math placement",
      level: "Passed Level 8.",
      clearLine: "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    });
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(html).toContain(">Math placement</h3>");
    expect(html).toContain(">Passed Level\u00a08.</p>");
    expect(html).not.toContain(">Clear<");
    expect(html.replaceAll("&#x27;", "'")).toContain(
      "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    );
    expect(view.next.plan).toBeNull();
  });

  // Decision 2026-12-12: a Level 8 Clear whose Start Plan joins the waitlist reads like any other report.
  it("gives a Level 8 Clear on the waitlist a Grade 9 goal and the usual next step", () => {
    // The loader gives the waitlist no checkout link: the waitlist card's button joins it in one click.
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
      label: "Math placement", level: "Passed Level 8.", goalLabel: "Goal", goal: "Grade 9", timing: "At their own pace",
      clearLine: "Sam passed the highest level checked in this test. Higher levels are coming soon.",
    });
    expect(view.next).toMatchObject({
      heading: "Ready to start Sam's learning program?", startLabel: "Start Sam's Plan", plan: null, clearCall: null,
      call: { ask: "Want to go over the results or ask about the program?", label: "Book a free call with our founders.", href: input.callHref },
    });
    expect(view.reach).toBeNull();
    expect(view.included?.items).toHaveLength(4);
    // A child who passed Level 8 is shown what comes next, not what they have just passed.
    expect(view.included?.sampleLevel).toBe("9");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(html).toContain('data-goal="true"');
    expect(html).toContain(">Grade\u00a09</p>");
    expect(html).not.toMatch(/What’s next|What&#x27;s next|Join the workbook waitlist|Level 9 workbooks/);
    // Quebec names the goal in secondary years, as its other reports do.
    expect(reportCardView({ ...input, clearWaitlist: true, subdivision: "QC" })?.placement.goal).toBe("Secondary 3");
    // Without the waitlist, the same Clear keeps its call-only step and no goal.
    const callOnly = reportCardView(input);
    expect(callOnly?.placement.goal).toBeNull();
    expect(callOnly?.next).toMatchObject({ startLabel: null, call: null, clearCall: { label: "Book a call" } });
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
      label: "Starts at", level: "Level 6", subline: "Grade 6 work",
      goal: "Grade 7", timing: "At their own pace",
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
    // Placed in Level 6 with Workbook 1 starting lower: the pages follow the workbook.
    expect(at("4")).toEqual(["Long division", "Multiplying 2 digits"]);
    // No Workbook 1 to name yet: the measured level.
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
    // Paper prints before a lazy image would load, so the print-only previews are eager.
    expect(html.match(/<img[^>]+\/api\/account\/report-preview\/fixture\/[^>]*>/g)?.filter((tag) => tag.includes('loading="lazy"'))).toEqual([]);
    const noCheckout = reportCardView({ ...input, startPlanHref: null });
    expect(renderToStaticMarkup(createElement(PlacementReportCard, { view: noCheckout! }))).not.toContain("report-v2-print-qr");
  });

  it("puts the parent's current step in the Next step section, in place of the report's own link to it", () => {
    const view = reportCardView(testData());
    if (!view) throw new Error("Expected the report card");
    const step = createElement("p", null, "Choose a plan");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view, step }));
    const section = html.match(/<section[^>]+data-report-section="next"[^]*?<\/section>/)?.[0];
    expect(html.match(/id="rpt-next"/g)).toHaveLength(1);
    expect(section).toContain('<h2 id="rpt-next">');
    expect(section).toContain("<p>Choose a plan</p>");
    expect(section).not.toContain('class="report-v2-action"');
    expect(section).toContain(view.next.call?.label);
    // Paper has no working buttons, so it keeps the way back to this step.
    expect(section).toContain("Scan or visit unicalearning.com/account/report/test?step=plan#rpt-next");
    expect(html).toContain('data-report-section="included"');

    const noPlan = reportCardView({ ...testData(), startPlanHref: null });
    expect(renderToStaticMarkup(createElement(PlacementReportCard, { view: noPlan!, step }))).not.toContain("report-v2-print-qr");
  });

  it.each([
    ["a starting child", "placed", "none"], ["a child with a plan", "placed", "existing"], ["a Clear", "clear", "v2-book"],
  ] as const)("shows a paused account the results of %s with no next step, plan contents or call", (_, status, enrolment) => {
    const input = testData();
    input.planning.enrolment = enrolment;
    if (enrolment !== "none") input.planning.workbook1 = null;
    if (status === "clear") input.attempt.result = { ...input.attempt.result, status, workingLevel: null, start: null };
    const open = reportCardView(input);
    if (!open) throw new Error("Expected the report card");
    const before = renderToStaticMarkup(createElement(PlacementReportCard, { view: open }));
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view: pausedReportCard(open) }));
    expect(before).toContain('id="rpt-next"');
    for (const part of ['id="rpt-next"', 'data-report-section="included"', "cal.com", "step=plan", input.dashboardHref]) expect(html).not.toContain(part);
    expect(html).toContain('id="report-v2-placement"');
    expect(html).toContain('id="report-v2-full"');
  });

  it("keeps the school grade when the child's region is not known", () => {
    expect(reportCardView({ ...testData(), regionLabel: null })?.schoolGrade).toBe("School grade: Grade 6");
  });

  it("shows at-own-pace timing under the goal even when the planner has an estimate", () => {
    const input = testData();
    input.planning.path.months = 1;
    const view = reportCardView(input);
    if (!view) throw new Error("Expected a redesigned report");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    const placement = html.match(/<section id="report-v2-placement"[^]*?<\/section>/)?.[0];
    const road = html.match(/<section[^>]+data-report-section="reach"[^]*?<\/section>/)?.[0];
    expect(placement).toContain('<p class="report-v2-value">Grade\u00a07</p>');
    expect(placement).toContain('<p class="report-v2-placement-subline">At their own pace</p>');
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
    expect(reach?.heading).toBe("Sam's road to Grade 8: 3 topics.");
    expect(reach?.steps.map(({ size }) => size)).toEqual([2, 1]);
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
    expect(view?.found.causeDetail).toBe("Workbook 1 practises this from the first pages, inside adding unlike fractions.");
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
    expect(strengths).toMatch(/Grade 4 quick check.*One question each on 2 topics\..*2 of 2 right/);
    expect(strengths).toMatch(/Grade 5 quick check.*One question each on 3 topics\..*3 of 3 right/);
    expect(html).toMatch(/<h4>Equivalent fractions<small> Grade 6<\/small><\/h4>.*0 of 1 right.*See the question.*aria-label="1 over 2".* = \?\/4/);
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
      { name: start.title, grade: "Grade 11", label: "Grade 11 · 2 topics", size: 2, topicCount: "2 topics", topics: [start, later11] },
      { name: later12.title, grade: "Grade 12", label: "Grade 12 · 1 topic", size: 1, topicCount: "1 topic", topics: [later12] },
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

  it.each([["4", "behind"], ["6", "at"], ["8", "ahead"]])("puts the school-grade label on the child's own grade when Level %s is %s", (levelName) => {
    const input = testData();
    input.attempt.levels = [{ levelId: "six", levelName }];
    expect(reportCardView(input)?.reach?.schoolGrade.grade).toBe("Grade 6");
  });

  it("labels the same-grade continuation and genuinely higher work using school grade", () => {
    const input = testData();
    input.attempt.grade = 7;
    input.schoolGrade = "Grade 7";
    input.planning.path.afterGoal = [
      { levelName: "7", label: "Grade 7", topics: [{ code: "7-1", title: "Integers" }] },
      { levelName: "8", label: "Grade 8", topics: [{ code: "8-1", title: "Ratios" }] },
    ];
    const view = reportCardView(input);
    expect(view?.reach?.continuation).toEqual([
      { grade: "Grade 7", levelName: "7", relation: "school", size: 1, fromTest: false, annotation: "Sam's school grade" },
      { grade: "Grade 8", levelName: "8", relation: "ahead", size: 1, fromTest: false, annotation: "Ahead of school grade" },
    ]);
    if (!view) throw new Error("Expected the report card");
    const html = renderToStaticMarkup(createElement(PlacementReportCard, { view }));
    expect(html).toContain('<strong>Grade 7</strong><span>Sam&#x27;s school grade</span>');
    expect(html).toContain('data-relation="ahead" data-level="8"');
    expect(html).toContain('<strong>Grade 8</strong><span>Ahead of school grade</span>');
    input.attempt.grade = 6;
    expect(reportCardView(input)?.reach?.continuation).toMatchObject([
      { grade: "Grade 7", levelName: "7", relation: "ahead", size: 1, fromTest: false, annotation: "Ahead of school grade" },
      { grade: "Grade 8", levelName: "8", relation: "ahead", size: 1, fromTest: false, annotation: null },
    ]);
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
    const missed = html.split('class="report-v2-missed-example"')[1]?.split("</ol>")[0];
    expect(missed).toContain("<strong>Question</strong>");
    expect(missed).toContain("<strong>Sam wrote</strong> 2, 4 <span>(Incorrect)</span>");
    expect(missed).toContain("<strong>Answer</strong>");
    expect(missed).not.toContain("Count the sides");
    expect(missed).not.toContain("report-v2-result-label");
  });

  it("typesets radicals and powers in both missed examples and full results", () => {
    const input = testData();
    input.questions = new Map([["6-2", [{
      id: "recorded", prompt: "Simplify sqrt((-2)^2) =□.", wrote: "2 x^2-3 x y", answer: "sqrt(4)", right: false, note: "Check x^2.",
    }]]]);
    const html = renderCard(input);
    expect(html).toContain('class="report-v2-questions"');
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
    expect(html.split("(z + 4)³</span>")).toHaveLength(3);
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
    expect(noGapHtml).toContain('<p class="report-v2-cause" data-evidence="false">The test checked the skills under');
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
      found: { cause: "The test didn't get far enough to check the skills underneath.", causeDetail: null },
      placement: { timing: "At their own pace" },
      reach: { heading: null },
    });
  });

  it("keeps the school grade in the header and uses the measured work grade with no plan", () => {
    const input = testData();
    const report = reportCardView({
      ...input, schoolGrade: "Grade 7", planning: undefined, attempt: { ...input.attempt, grade: 7 },
    });
    expect(report).toMatchObject({
      schoolGrade: "School grade: Grade 7, British Columbia",
      placement: { label: "Starts at", level: "Level 6", subline: "Grade 6 work", timing: "At their own pace" },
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
        subline: "Grade 6 work",
        goal: "Secondary 1",
        timing: "At their own pace",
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
    expect(reportCardView(input)?.placement).toMatchObject({ subline: "Grade 6 work", goal: "Grade 7" });
  });

  it("uses Calc names for placement and goals", () => {
    const input = testData();
    input.attempt.levels = [{ levelId: "six", levelName: "Calc 1" }];
    input.planning.path.goal = { label: "Calc 2", levelName: "Calc 2" };
    expect(reportCardView(input)).toMatchObject({
      placement: { level: "Calc 1", subline: "Ahead of Sam's grade at school", goal: "Calc 2", timing: "At their own pace" },
    });
  });

  it("shows an early sign and the existing-start line while keeping the measured level", () => {
    const input = testData();
    input.attempt.result.status = "early-sign";
    if (!input.planning.workbook1) throw new Error("Expected the synthetic start");
    input.planning.workbook1.stillStarts = true;
    expect(reportCardView(input)).toMatchObject({
      placement: { level: "Level 6", foundations: expect.stringContaining("quick review of the foundations") },
      reach: { start: "Workbook 1 still starts with adding unlike fractions." },
    });
  });

  it.each(["existing", "v2-book"] as const)("keeps results and goal without a purchase or path for %s", (enrolment) => {
    const input = testData();
    input.attempt.result.status = "early-sign";
    input.planning = { ...input.planning, enrolment, workbook1: null };
    const view = reportCardView(input);
    expect(view).toMatchObject({
      placement: { goal: "Grade 7", foundations: null, timing: "At their own pace" },
      found: { cause: "Likely cause: equivalent fractions.", causeDetail: null },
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
        placement: { label: "Math placement", level: `Passed ${top === "12" ? "Level 12" : top}.`, subline: null, timing: null, clearLine: "Sam passed the highest level checked in this test.", goal: null },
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
