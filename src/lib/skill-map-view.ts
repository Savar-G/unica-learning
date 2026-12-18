import {
  BC_SKILL_MAP, REPORTED_STRAND, REPORTED_STRAND_NAMES, skillStates,
  type Grade, type Level, type ReportedStrand, type SkillMapGrade, type SkillMark, type SkillState, type SkillTestResult, type StandardSkillState,
} from "@/lib/assessment";

export interface SkillTileView {
  code: string;
  name: string;
  grade: SkillMapGrade;
  state: SkillState;
  why: string;
  skills: string[];
  workbookLine: string | null;
}

export interface SkillAreaView {
  area: ReportedStrand;
  name: string;
  tiles: SkillTileView[];
}

export interface SkillMapViewInput {
  firstName: string;
  schoolGrade: Grade;
  workingLevel: Level | null;
  tests: readonly SkillTestResult[];
  workbookStandards: readonly string[];
  workbookNumber: number | null;
  marks: readonly SkillMark[];
  day: (at: string) => string;
}

const AREA_ORDER: readonly ReportedStrand[] = ["number", "fractions", "algebra", "shapes"];

const capital = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

const inWorkbookLine = (workbookNumber: number | null) => (workbookNumber === null ? "This is in the current workbook." : `This is in Workbook ${workbookNumber}.`);

export function skillWhy(s: StandardSkillState, { firstName: name, workbookNumber, day }: Pick<SkillMapViewInput, "firstName" | "workbookNumber" | "day">): string {
  switch (s.reason) {
    case "failed_review":
      return `${name} had mastered this, then made a mistake on it on ${s.evidence === "test" ? "a newer test" : "a marked page"}.`;
    case "secure_on_test":
      return s.state === "mastered"
        ? `${name} got every counted answer on this right on the test${s.evidenceAt ? ` on ${day(s.evidenceAt)}` : ""}.`
        : `${name} got most counted answers on this right on the test, but not every one.`;
    case "held_on_review":
      return `${name} got most of this right on marked pages, and right again on a later review.`;
    case "in_workbook":
      return inWorkbookLine(workbookNumber);
    case "needs_attention_on_test":
      return `${name}'s test showed that this needs more practice.`;
    case "above_school_grade":
      return `This is above ${name}'s school grade, so a mistake here is not a weakness.`;
    case "early_sign_on_test":
      return `There are too few counted answers from ${name}'s test on this to say yet.`;
    case "developing_on_test":
      return `${name} got some counted answers on this right on the test, but not every one.`;
    case "no_evidence":
      return `There is not enough from ${name}'s test to say yet.`;
  }
}

export function shownSkillStates(input: Pick<SkillMapViewInput, "schoolGrade" | "workingLevel" | "tests" | "workbookStandards" | "marks">): StandardSkillState[] {
  const { schoolGrade, workingLevel, tests, workbookStandards, marks } = input;
  const stateOf = new Map(skillStates({ schoolGrade, tests, workbookStandards, marks }).map((s) => [s.standard, s]));
  const inWorkbook = new Set(workbookStandards);
  return BC_SKILL_MAP.standards.filter((s) => inWorkbook.has(s.code) || s.grade === workingLevel).map((s) => stateOf.get(s.code)!);
}

export function skillMapView(input: SkillMapViewInput): SkillAreaView[] {
  const { workbookStandards, workbookNumber } = input;
  const stateOf = new Map(shownSkillStates(input).map((s) => [s.standard, s]));
  const inWorkbook = new Set(workbookStandards);
  const shown = BC_SKILL_MAP.standards.filter((s) => stateOf.has(s.code));
  return AREA_ORDER.flatMap((area) => {
    const tiles = shown.filter((s) => REPORTED_STRAND[s.strand] === area).map((s): SkillTileView => {
      const state = stateOf.get(s.code)!;
      return {
        code: s.code,
        name: capital(s.text),
        grade: s.grade,
        state: state.state,
        why: skillWhy(state, input),
        skills: s.skills.map((k) => k.text),
        workbookLine: inWorkbook.has(s.code) && state.reason !== "in_workbook" ? inWorkbookLine(workbookNumber) : null,
      };
    });
    return tiles.length > 0 ? [{ area, name: REPORTED_STRAND_NAMES[area], tiles }] : [];
  });
}

export type TopicWord = "Strong" | "Getting there" | "Needs help";

export interface TopicBarView {
  name: string;
  word: TopicWord;
  share: number;
}

export function topicBars(areas: readonly SkillAreaView[], help: ReadonlySet<string>): TopicBarView[] {
  return areas.map(({ name, tiles }): TopicBarView => {
    const mastered = tiles.filter((t) => t.state === "mastered").length;
    const needHelp = tiles.filter((t) => help.has(t.code)).length;
    const word: TopicWord = mastered === tiles.length ? "Strong" : mastered === 0 && needHelp > 0 ? "Needs help" : "Getting there";
    return { name, word, share: mastered / tiles.length };
  });
}
