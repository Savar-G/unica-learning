import { describe, expect, it } from "vitest";
import { factRowName, type ReportState } from "@/lib/report-wording";
import { reportCardView } from "./card-view";
import { renderResultsEmail } from "./results-email";

const links = {
  report: "https://unicalearning.com/account/report/sam?src=email",
  retake: "https://unicalearning.com/account/report/sam?src=email#report-rush-title",
  call: "https://unicalearning.com/r/call?key=sam",
  dashboard: "https://unicalearning.com/account?child=sam",
};

function sample({ grade = 6, early = false, clear = false, written = false, floor = false, enrolment = "none", retakeAvailable = true, lowerGap = false }:
  { grade?: number; early?: boolean; clear?: boolean; written?: boolean; floor?: boolean; enrolment?: "none" | "existing" | "v2-book"; retakeAvailable?: boolean; lowerGap?: boolean } = {}) {
  const workbook1 = {
    code: "6-4", title: "Adding unlike fractions", levelId: "six", levelName: "6",
    index: 4, total: 20, stillStarts: written, foundationGrade: null,
  };
  const card = reportCardView({
    attempt: {
      grade,
      ...(floor && { liveLevels: { lower: 3, upper: 8 } }),
      levels: [{ levelId: "six", levelName: "6" }, ...(floor ? [{ levelId: "three", levelName: "3" }] : []), ...(clear ? [{ levelId: "twelve", levelName: "12" }] : [])],
      topicTitles: { "6-4": workbook1.title, "6-2": "Equivalent fractions" },
      result: {
        rulesVersion: "test", status: clear ? "clear" : early ? "early-sign" : "placed",
        start: clear ? null : floor ? { levelId: "three", topicId: "3-1" } : { levelId: "six", topicId: "6-4" }, workingLevel: clear ? null : "six", cutStep: null,
        rootCauseStatus: "checked", levelEvidence: [], levels: clear ? [{ levelId: "twelve", passed: true, by: "probe" }] : [], answers: [], topicStates: [],
        gapTopics: clear && !lowerGap ? [] : [{ levelId: "six", topicId: "6-2", source: "hole" }],
      },
    },
    planning: {
      enrolment, workbook1: clear || enrolment !== "none" ? null : workbook1, plan: null, liveSnapshotMatches: false,
      path: { workingGrade: "Grade 6", goal: null, months: null, stretchTopics: null, stopsAt: null, steps: [], towardGoal: [], afterGoal: [] },
    },
    childName: "Sam", regionLabel: null, dateLabel: "December 5, 2026", schoolGrade: `Grade ${grade}`,
    dashboardHref: links.dashboard, startPlanHref: null, callHref: links.call, questions: new Map(),
  });
  if (!card) throw new Error("Missing sample report.");
  return { childName: "Sam", parentName: null, state: card.state, card, links,
    facts: { retakeAvailable, v2Book: enrolment === "v2-book" }, strength: factRowName("addition") };
}

function render(input: Parameters<typeof renderResultsEmail>[0]) {
  const message = renderResultsEmail(input);
  if (!message) throw new Error("Missing sample email.");
  return message;
}

describe("Assessment v2 results email", () => {
  it.each([5, 6, 7])("puts the real grade comparison directly after the headline (Grade %i)", (grade) => {
    const input = sample({ grade });
    const result = render(input);
    expect(result.subject).toBe("Sam's math results are ready");
    expect(result.html).toContain(">Level\u00a06 is the right place for Sam to start.</p>");
    expect(result.text.split("\n\n").slice(0, 8)).toEqual([
      "Hi,",
      "Level 6 is the right place for Sam to start.",
      input.card.emailComparison,
      "Strong at addition facts: every question right.",
      "Likely cause: equivalent fractions.",
      "Workbook 1 starts with adding unlike fractions, topic 4 of 20 in Grade 6.",
      `See Sam's report: ${links.report}`,
      `Want to go over the results? Book a free call with our founders: ${links.call}`,
    ]);
    expect(result.html).toContain(`href="${links.call}"`);
    expect(result.html).not.toContain("See every topic");
  });

  it("adds the early-sign note and uses the committed start when it is already written", () => {
    const result = render(sample({ early: true, written: true }));
    expect(result.text).toContain("Workbook 1 still starts with adding unlike fractions.");
    expect(result.text).toContain("quick review of the foundations");
    expect(result.text.indexOf("still starts")).toBeLessThan(result.text.indexOf("quick review"));
  });

  it("distinguishes the floor recommendation from the retained workbook start in both email formats", () => {
    const result = render(sample({ written: true, floor: true }));
    for (const body of [result.text, result.html]) {
      expect(body).toContain("The test recommends Level 3, Topic 1, the first available topic.");
      expect(body).toContain("Workbook 1 still starts with adding unlike fractions.");
      expect(body).not.toContain("Level 3 is the right place for Sam to start.");
      expect(body).not.toContain("Sam starts at Level 3");
    }
  });

  it("uses the approved subject for the floor preview while keeping the placement line in the body", () => {
    const result = render(sample({ floor: true }));
    expect(result.html).toContain('mso-hide:all">Sam&#39;s math results are ready</span>');
    expect(result.text).toContain("Grade 3 work, where Sam starts");
    expect(result.text).toContain("Sam is in Grade 6 at school.");
    const early = render(sample({ floor: true, early: true }));
    expect(early.text).toContain("The assessment suggests starting with Grade 3 work.");
    expect(early.text).not.toContain("Sam is in Grade 6 at school.");
  });

  it("keeps the placement but removes the Workbook 1 and call lines for an enrolled child", () => {
    const result = render(sample({ early: true, enrolment: "existing" }));
    expect(result.text).toContain("Level 6 is the right place");
    expect(result.text).toContain(`See the report: ${links.report}`);
    expect(result.text).not.toMatch(/Workbook 1|call with|Retake/);
  });

  it.each(["none", "existing", "v2-book"] as const)("shows the top result with the dashboard only for a v2 book (%s)", (enrolment) => {
    const result = render(sample({ clear: true, enrolment }));
    expect(result.text.split("\n\n").slice(1, 5)).toEqual([
      "Passed Level 12.", "Sam passed the highest level checked in this test.", `Book a call: ${links.call}`, `See Sam's report: ${links.report}`,
    ]);
    expect(result.text.includes(`Continue in Sam's dashboard: ${links.dashboard}`)).toBe(enrolment === "v2-book");
    expect(result.html).toContain(">Passed Level\u00a012.</p>");
    expect(result.html).not.toContain("&amp;nbsp;");
    expect(result.html).toContain("Sam passed the highest level checked in this test.");
    expect(result.text).not.toMatch(/Strong at|Workbook 1|Retake the test|\bClear\b/);
  });

  it("includes the actual lower-grade gap in both top-pass email formats", () => {
    const { text, html } = render(sample({ clear: true, lowerGap: true }));
    for (const content of [text, html]) {
      expect(content).toContain("The report also shows a gap in Grade 6 work.");
      expect(content).not.toContain("Higher levels are coming soon.");
    }
  });

  it.each([true, false])("shows only the rushed guidance and available actions (retake %s)", (retakeAvailable) => {
    const input = sample({ retakeAvailable, early: true, enrolment: "v2-book" });
    const state: ReportState = { ...input.state, rush: "rushed" };
    const result = render({ ...input, state });
    expect(result.subject).toBe("Sam's math results: one quick note");
    expect(result.text).toContain("may not show what they really know.");
    expect(result.text.includes("A retake usually gives a clearer picture.")).toBe(retakeAvailable);
    expect(result.html.includes(`href="${links.retake}"`)).toBe(retakeAvailable);
    expect(result.text).toContain(`See the report: ${links.report}`);
    expect(result.text).not.toMatch(/Level 6|Strong at|Likely cause|foundations|dashboard|Book a call/);
    expect(renderResultsEmail({ ...input, state: { ...state, rush: "seenAnyway" } })).toBeNull();
  });

  it("escapes the parent's greeting in the HTML version", () => {
    expect(render({ ...sample(), parentName: "<script>" }).html).toContain("Hi &lt;script&gt;,");
  });
});
