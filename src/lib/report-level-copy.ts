import { LEGACY_TOP_LEVEL, TOP_LEVEL, UP_ROUTE_TOP, comparedGrade, type Province, type ReportModel } from "@/lib/assessment";
import type { ReportView } from "@/lib/report-view";

/** "grade 3", or "kindergarten" for level 0. */
export const levelName = (level: number | null) => level === null ? "no level" : level === 0 ? "kindergarten" : `grade ${level}`;

export function workbookStartNotes(start: ReportModel["workbookStart"]): string[] {
  return start ? [`Workbook starting point: Level ${start.level}, topic ${start.topic}.`] : [];
}

export function teamPlacementNotes(model: ReportModel, province: Province): string[] {
  const { level } = model;
  const tested = comparedGrade(level);
  return [
    `School grade: ${level.grade === 0 ? "Kindergarten" : level.grade} (${province})${level.grade > tested ? `, tested up to grade ${tested}` : ""}`,
    `Working level: ${levelName(level.working)} (${model.howWeHelp})${level.atCeiling ? ", at the top of what the test reached" : ""}${level.confidence === "low" ? ", low confidence: no level cleared" : ""}${level.certainty ? `, ${level.certainty}` : ""}`,
    ...workbookStartNotes(model.workbookStart),
  ];
}

const HELP_TITLE: Record<ReportModel["howWeHelp"], string> = {
  behind: "Catch up, then move ahead",
  "on-grade": "Get ahead",
  ahead: "Go further",
};

/**
 * What the books do for this child (D-084): behind = catch up, then move ahead; on grade = get ahead; ahead = go further.
 * Extra practice is named only when an area measured below Secure: never invent a weakness.
 */
export function howWeHelp(v: ReportView): { title: string; text: string } {
  const { working, grade } = v.model.level;
  const name = v.childName;
  const practice = v.model.strands.some((s) => s.status !== "secure") ? ", with extra practice in the areas marked Developing or Needs attention" : "";
  const title = HELP_TITLE[v.model.howWeHelp];
  const start = v.model.workbookStart;
  if (start?.level === 2) {
    return { title: "Build the basics", text: `${name} will practise adding and subtracting before moving on to Level 3.` };
  }
  if (start?.level === 3 && working === 2) {
    return { title: "Start at Level 3", text: `${name} showed the addition and subtraction skills this level builds on.` };
  }
  // D-153, D-156: a Grade 8 child (and a Grade 9 child tested before D-158) gets grade 9 topics only through the level
  // tests, never straight from this test.
  const compared = comparedGrade(v.model.level);
  const gradeNine = `grade 9 topics one level at a time, each after ${name} passes the level test on the grade 8 skills it builds on`;
  // Keep the Grade 9 wording (D-158) and use the same wording at the upper endpoint.
  if ((grade === LEGACY_TOP_LEVEL && compared === grade) || grade === TOP_LEVEL) {
    const top = levelName(grade);
    switch (v.model.howWeHelp) {
      case "behind":
        return { title, text: `${name}'s first book starts at ${levelName(working)} work${practice}. After each photo check-in, we see what is secure and move the next book on, up to ${top} work.` };
      case "on-grade":
        return { title, text: `${name}'s books keep ${top} work steady${practice}, and add harder ${top} problems when ${name} is ready.` };
      case "ahead":
        break;
    }
  }
  if (grade >= UP_ROUTE_TOP && compared === UP_ROUTE_TOP) {
    switch (v.model.howWeHelp) {
      case "behind":
        return { title, text: `${name}'s first book starts at ${levelName(working)} work${practice}. After each photo check-in, we see what is secure and move the next book on: to grade 8 work, then to ${gradeNine}.` };
      case "on-grade":
        return { title, text: `${name}'s books keep grade 8 work steady${practice}, and bring in ${gradeNine}.` };
      case "ahead":
        break;
    }
  }
  switch (v.model.howWeHelp) {
    case "behind":
      return { title, text: `${name}'s first book starts at ${levelName(working)} work${practice}. After each photo check-in, we see what is secure and move the next book on: to ${levelName(grade)} work, then past it when ${name} is ready.` };
    case "on-grade":
      return { title, text: `${name}'s books keep ${levelName(grade)} work steady${practice}, and bring in ${levelName(Math.min(grade + 1, TOP_LEVEL))} topics when ${name} is ready, so ${name} sees them before the class does.` };
    case "ahead":
      return { title, text: `${name} already does ${levelName(working)} work. The books start there${practice}, so ${name} learns new things instead of repeating known work, and the topics from school stay covered.` };
  }
}
