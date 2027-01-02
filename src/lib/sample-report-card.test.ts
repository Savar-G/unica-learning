import { expect, it } from "vitest";
import { reportCardView } from "@/lib/assessment-v2-report/card-view";

const START = { code: "3-6", title: "Multiplying by 6 and 7", levelId: "three", levelName: "3", index: 6, total: 20 };
const TITLES = {
  "2-3": "Adding two-digit numbers", "2-6": "Subtracting two-digit numbers", "3-1": "Multiplying by 2, 5 and 10", "3-3": "Multiplying by 3 and 4",
  "3-6": START.title, "3-12": "Dividing by 6 and 7",
};
const asked = (topicId: keyof typeof TITLES, answers: boolean[]) => ({
  levelId: topicId.startsWith("2") ? "two" : "three", topicId, answers,
  state: answers.every(Boolean) ? "passed-test-questions" as const : "not-passed" as const, verdict: answers.every(Boolean),
});

const answered = (rows: [string, string, string][]) => rows.map(([prompt, wrote, answer], index) => ({
  id: `${prompt}-${index}`, prompt, wrote, answer, right: wrote === answer, note: null,
}));
const QUESTIONS = new Map([
  ["2-3", answered([["24 + 13 = □", "37", "37"], ["45 + 32 = □", "77", "77"]])],
  ["2-6", answered([["58 - 23 = □", "35", "35"], ["96 - 41 = □", "55", "55"]])],
  ["3-1", answered([["5 × 7 = □", "35", "35"], ["10 × 6 = □", "60", "60"]])],
  ["3-3", answered([["3 × 8 = □", "24", "24"], ["4 × 9 = □", "32", "36"]])],
  ["3-6", answered([["6 × 8 = □", "42", "48"], ["7 × 5 = □", "35", "35"], ["7 × 6 = □", "49", "42"]])],
]);

function card(childName: string) {
  return reportCardView({
    childName, schoolGrade: "Grade 4", regionLabel: "British Columbia", dateLabel: "November 4, 2026", dashboardHref: "/account",
    startPlanHref: "/account/report/sample-report?step=plan#rpt-next", callHref: "https://cal.com/unicalearning/15min",
    attempt: {
      grade: 4, levels: [{ levelId: "two", levelName: "2" }, { levelId: "three", levelName: "3" }], topicTitles: TITLES,
      result: {
        rulesVersion: "sample", status: "placed", start: { levelId: "three", topicId: START.code }, workingLevel: "three", cutStep: null, rootCauseStatus: "checked",
        gapTopics: [{ levelId: "three", topicId: "3-3", source: "builds-on", explains: { levelId: "three", topicId: START.code } }],
        levelEvidence: [], levels: [], answers: [],
        topicStates: [
          asked("2-3", [true, true]), asked("2-6", [true, true]), asked("3-1", [true, true]), asked("3-3", [true, false]), asked("3-6", [false, true, false]),
        ],
      },
    },
    planning: {
      enrolment: "none", workbook1: { ...START, stillStarts: false }, plan: null, liveSnapshotMatches: false,
      path: {
        workingGrade: "Grade 3", goal: { label: "Grade 4", levelName: "4" }, months: null, stopsAt: null, stretchTopics: 0,
        steps: [{ name: START.title, topics: [START, { code: "3-12", title: TITLES["3-12"] }] }], towardGoal: [], afterGoal: [],
      },
    },
    questions: QUESTIONS,
  });
}

it("keeps the sample report card equal to what the real report builds", async () => {
  await expect(`${JSON.stringify(card("CHILDNAME"), null, 1)}\n`).toMatchFileSnapshot("./sample-report-card.json");
});
