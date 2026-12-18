import { BANKS } from "./bank";
import { parentTextProblem } from "./ai-checks";
import { REPORTED_STRAND, REPORTED_STRAND_NAMES, bandFor } from "./constants";
import { levelCertainty, storedLevelCertainty, strandCertainty, strandStatus, workingLevelOf, type Certainty } from "./certainty";
import { factsStandards, type FactsResult } from "./facts";
import { TOO_FAST_MS, helpLikely, type Flag, type HelpAnswer } from "./flags";
import { testedGrade } from "./grades";
import { RUSH_RUN, paceOf } from "./rushing";
import { fromRemovedRound } from "./question-template";
import type { Interest, LearningGoal, LearningStyle, MathFeeling, WeeklyTime } from "@/lib/learning-style";
import { ASSESSMENT_SKILL_MAP } from "./skill-map";
import type { SkillTestResult } from "./skill-state";
import type { Grade, Level, LevelResult, Placement, Province, Question, ReportedStrand, Route, StrandStatus } from "./types";

export const PROFILE_SCHEMA_VERSION = 1;

export const LATE_DROP_POINTS = 30;
export const LATE_THIRD_MIN = 3;

export interface ProfileAnswer {
  question: Pick<Question, "id" | "templateId" | "level" | "strand" | "prompt" | "answer">;
  response: string;
  correct: boolean;
  misconception: string | null;
  timeMs: number;
  work: { required: boolean; drawing: boolean; typed: boolean };
  readAloud: number | null;
  away: { count: number; ms: number } | null;
}

export interface ProfileLearning {
  styles: readonly LearningStyle[];
  interests: readonly Interest[];
  feeling: MathFeeling | null;
  goal: LearningGoal | null;
  weeklyTime: WeeklyTime | null;
}

export interface ProfileInput {
  placement: Placement;
  answers: readonly ProfileAnswer[];
  help: HelpAnswer | null;
  learning: ProfileLearning | null;
}

export interface Tally {
  correct: number;
  total: number;
}

export interface ProfileStrand extends Tally {
  strand: ReportedStrand;
  name: string;
  level: Level;
  levelCertainty: Certainty;
  status: StrandStatus;
  certainty: Certainty;
}

export interface ProfileStandard extends Tally {
  code: string;
  text: string;
  grade: Level;
  strand: ReportedStrand;
  aboveGrade: boolean;
  status: StrandStatus;
  certainty: Certainty;
}

export type ProfileStrength = Omit<ProfileStandard, "status">;

export interface ProfileWrongAnswer {
  questionId: string;
  templateId: string;
  prompt: string;
  response: string;
  rightAnswer: string;
  misconception: string | null;
}

export interface ProfileStruggle extends ProfileStandard {
  wrong: ProfileWrongAnswer[];
  misconceptions: string[];
}

export interface Thirds {
  first: Tally;
  last: Tally;
  drop: boolean | null;
}

export interface ProfileBehaviour {
  medianMs: number | null;
  veryFast: number;
  unreliable: boolean;
  rushRuns: number;
  leftOut: number;
  thirds: Thirds;
  whiteboard: { required: number; requiredWithWork: number; optionalWithWork: number };
  readAloud: { recorded: number; questions: number; uses: number } | null;
  away: { recorded: number; questions: number; times: number; ms: number } | null;
  help: { answer: HelpAnswer | null; flags: Flag[]; likely: boolean };
}

export type StandardRef = Pick<ProfileStandard, "code" | "text" | "strand">;

export interface ProfileUnknowns {
  untested: StandardRef[];
  earlySigns: { level: boolean; strands: ReportedStrand[] };
  checkNext: (StandardRef & { reason: "confirm-struggle" | "untested-in-early-sign-area" })[];
}

export interface AiWritten<T> {
  model: string;
  value: T;
}

export interface PlanPart {
  percent: number;
  standards: string[];
}

export interface WorkbookPlan {
  review: PlanPart;
  practise: PlanPart;
  stretch: PlanPart;
}

export interface ProfileAi {
  likelyCauses?: AiWritten<Record<string, string>>;
  howToHelp?: AiWritten<Record<string, string>>;
  nextChallenge?: AiWritten<string[]>;
  workbookPlan?: AiWritten<WorkbookPlan>;
}

export interface LearnerProfile {
  schemaVersion: typeof PROFILE_SCHEMA_VERSION;
  test: { grade: Grade; testedTo?: Level; province: Province; route: Route; answered: number };
  level: { working: Level; certainty: Certainty; confidence: Placement["confidence"]; atCeiling: boolean };
  strands: ProfileStrand[];
  standards: ProfileStandard[];
  strengths: ProfileStrength[];
  struggles: ProfileStruggle[];
  facts: FactsResult | null;
  behaviour: ProfileBehaviour;
  preferences: { styles: LearningStyle[]; interests: Interest[] };
  parent: { feeling: MathFeeling | null; goal: LearningGoal | null; weeklyTime: WeeklyTime | null };
  unknowns: ProfileUnknowns;
  ai?: ProfileAi;
}

const TEMPLATES = new Map(Object.values(BANKS).flat().map((t) => [t.id, t]));
const STANDARDS = new Map(ASSESSMENT_SKILL_MAP.standards.map((s) => [s.code, s]));
const standardOf = (a: ProfileAnswer) => TEMPLATES.get(a.question.templateId)?.standard;

export const curriculumOrder = (a: Pick<ProfileStandard, "code" | "grade">, b: Pick<ProfileStandard, "code" | "grade">) =>
  a.grade - b.grade || Number(a.code.match(/\d+$/)?.[0] ?? 0) - Number(b.code.match(/\d+$/)?.[0] ?? 0) || a.code.localeCompare(b.code);

const SEVERITY: Record<StrandStatus, number> = { "needs-attention": 0, developing: 1, secure: 2 };

export const worstFirst = (a: Pick<ProfileStandard, "code" | "grade" | "status">, b: Pick<ProfileStandard, "code" | "grade" | "status">) =>
  SEVERITY[a.status] - SEVERITY[b.status] || curriculumOrder(a, b);

const tally = (answers: readonly { correct: boolean }[]): Tally => ({ correct: answers.filter((a) => a.correct).length, total: answers.length });

function levelsOf(answers: readonly ProfileAnswer[], scored: (a: ProfileAnswer) => boolean): LevelResult[] {
  return [...new Set(answers.map((a) => a.question.level))]
    .sort((a, b) => a - b)
    .map((level) => ({ level, ...tally(answers.filter((a) => a.question.level === level && scored(a))) }));
}

function standardsOf(counted: readonly ProfileAnswer[], grade: Grade): ProfileStandard[] {
  return [...new Set(counted.flatMap((a) => standardOf(a) ?? []))].map((code): ProfileStandard => {
    const mine = counted.filter((a) => standardOf(a) === code);
    const known = STANDARDS.get(code);
    const level = known?.grade ?? mine[0].question.level;
    const { correct, total } = tally(mine);
    return {
      code,
      text: known?.text ?? "",
      grade: level,
      strand: REPORTED_STRAND[known?.strand ?? mine[0].question.strand],
      aboveGrade: level > grade,
      correct,
      total,
      status: strandStatus(correct, total),
      certainty: strandCertainty(correct, total),
    };
  }).sort(curriculumOrder);
}

function thirdsOf(answers: readonly ProfileAnswer[], start: Level): Thirds {
  const size = Math.floor(answers.length / 3);
  const atGrade = (part: readonly ProfileAnswer[]) => tally(part.filter((a) => a.question.level === start));
  const first = atGrade(answers.slice(0, size));
  const last = atGrade(answers.slice(answers.length - size));
  if (first.total < LATE_THIRD_MIN || last.total < LATE_THIRD_MIN) return { first, last, drop: null };
  return { first, last, drop: 100 * (first.correct * last.total - last.correct * first.total) >= LATE_DROP_POINTS * first.total * last.total };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function behaviourOf(input: ProfileInput): ProfileBehaviour {
  const { placement, answers, help } = input;
  const timed = answers.map((a) => ({ questionId: a.question.id, timeMs: a.timeMs, correct: a.correct }));
  const pace = paceOf(timed);
  let rushRuns = 0;
  let run = 0;
  for (const a of [...timed, null]) {
    if (a && a.timeMs < TOO_FAST_MS) run++;
    else {
      if (run >= RUSH_RUN) rushRuns++;
      run = 0;
    }
  }
  const read = answers.flatMap((a) => (a.readAloud === null ? [] : [a.readAloud]));
  const away = answers.flatMap((a) => (a.away === null ? [] : [a.away]));
  const withWork = (a: ProfileAnswer) => a.work.drawing || a.work.typed;
  return {
    medianMs: median(answers.map((a) => a.timeMs)),
    veryFast: pace.veryFast,
    unreliable: pace.unreliable,
    rushRuns,
    leftOut: placement.pace?.leftOut.length ?? 0,
    thirds: thirdsOf(answers, testedGrade(placement.grade, placement.levels)),
    whiteboard: {
      required: answers.filter((a) => a.work.required).length,
      requiredWithWork: answers.filter((a) => a.work.required && withWork(a)).length,
      optionalWithWork: answers.filter((a) => !a.work.required && withWork(a)).length,
    },
    readAloud: read.length === 0 ? null : { recorded: read.length, questions: read.filter((n) => n > 0).length, uses: read.reduce((n, x) => n + x, 0) },
    away: away.length === 0 ? null : {
      recorded: away.length,
      questions: away.filter((x) => x.count > 0).length,
      times: away.reduce((n, x) => n + x.count, 0),
      ms: away.reduce((n, x) => n + x.ms, 0),
    },
    help: { answer: help, flags: placement.flags ?? [], likely: helpLikely(placement.flags) },
  };
}

export function learnerProfile(input: ProfileInput): LearnerProfile | null {
  const { placement, answers, learning } = input;
  if (placement.workingLevel === null || placement.scoredAgainst !== "BC") return null;
  const leftOut = new Set(placement.pace?.leftOut ?? []);
  const scored = (a: ProfileAnswer) => !leftOut.has(a.question.id);
  const counted = answers.filter(scored);

  const strands = bandFor(placement.grade).strands.flatMap((strand): ProfileStrand[] => {
    const result = placement.strands.find((s) => s.strand === strand);
    const mine = answers.filter((a) => REPORTED_STRAND[a.question.strand] === strand);
    if (!result || mine.length === 0) return [];
    const levels = levelsOf(mine, scored);
    return [{
      strand,
      name: REPORTED_STRAND_NAMES[strand],
      level: workingLevelOf(levels),
      levelCertainty: levelCertainty(levels),
      status: result.status,
      correct: result.correct,
      total: result.total,
      certainty: result.certainty ?? strandCertainty(result.correct, result.total),
    }];
  });

  const standards = standardsOf(counted, placement.grade);
  const strengths = standards.filter((s) => s.status === "secure")
    .map(({ code, text, grade, strand, aboveGrade, correct, total, certainty }): ProfileStrength => ({ code, text, grade, strand, aboveGrade, correct, total, certainty }));
  const struggles = standards
    .filter((s) => !s.aboveGrade && s.status !== "secure")
    .sort(worstFirst)
    .map((s): ProfileStruggle => {
      const wrong = counted.filter((a) => !a.correct && standardOf(a) === s.code).map((a) => ({
        questionId: a.question.id,
        templateId: a.question.templateId,
        prompt: a.question.prompt,
        response: a.response,
        rightAnswer: a.question.answer,
        misconception: a.misconception,
      }));
      return { ...s, wrong, misconceptions: [...new Set(wrong.flatMap((w) => w.misconception ?? []))] };
    });

  const tested = new Set([...standards.map((s) => s.code), ...factsStandards(placement.facts?.families ?? [])]);
  const start = testedGrade(placement.grade, placement.levels);
  const untested = ASSESSMENT_SKILL_MAP.standards
    .filter((s) => s.grade === start && !tested.has(s.code))
    .map((s): StandardRef => ({ code: s.code, text: s.text, strand: REPORTED_STRAND[s.strand] }))
    .sort((a, b) => curriculumOrder({ ...a, grade: start }, { ...b, grade: start }));
  const uncertain = strands.filter((s) => s.certainty === "early-sign").map((s) => s.strand);
  const levelSure = storedLevelCertainty({ confidence: placement.confidence, certainty: placement.levelCertainty }) ?? levelCertainty(placement.levels);
  const ref = ({ code, text, strand }: StandardRef): StandardRef => ({ code, text, strand });

  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    test: { grade: placement.grade, testedTo: testedGrade(placement.grade, placement.levels), province: placement.province, route: placement.route, answered: answers.length },
    level: {
      working: placement.workingLevel,
      certainty: levelSure,
      confidence: placement.confidence,
      atCeiling: placement.atCeiling,
    },
    strands,
    standards,
    strengths,
    struggles,
    facts: placement.facts,
    behaviour: behaviourOf(input),
    preferences: { styles: [...(learning?.styles ?? [])], interests: [...(learning?.interests ?? [])] },
    parent: { feeling: learning?.feeling ?? null, goal: learning?.goal ?? null, weeklyTime: learning?.weeklyTime ?? null },
    unknowns: {
      untested,
      earlySigns: { level: levelSure === "early-sign", strands: uncertain },
      checkNext: [
        ...struggles.filter((s) => s.certainty === "early-sign").map((s) => ({ ...ref(s), reason: "confirm-struggle" as const })),
        ...untested.filter((s) => uncertain.includes(s.strand)).map((s) => ({ ...s, reason: "untested-in-early-sign-area" as const })),
      ],
    },
  };
}

const RETIRED_PARTS = ["wordsOrNumbers"] as const;

export function storedProfile(value: unknown): LearnerProfile | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if ((value as { schemaVersion?: unknown }).schemaVersion !== PROFILE_SCHEMA_VERSION) return null;
  const stored: Record<string, unknown> = { ...value };
  for (const part of RETIRED_PARTS) delete stored[part];
  const profile = stored as unknown as LearnerProfile;
  const certainty = storedLevelCertainty(profile.level) ?? profile.level.certainty;
  const { ai: written, ...facts } = profile;
  const ai = written && storedAi(written, profile.test.grade);
  return {
    ...facts,
    struggles: profile.struggles.map(withoutRoundAnswers),
    level: { ...profile.level, certainty },
    unknowns: { ...profile.unknowns, earlySigns: { ...profile.unknowns.earlySigns, level: certainty === "early-sign" } },
    ...(ai ? { ai } : {}),
  };
}

export function profileSkillResults(profile: unknown, finishedAt: string, unreliable: boolean): SkillTestResult[] {
  return (storedProfile(profile)?.standards ?? []).map((s) => ({ standard: s.code, correct: s.correct, total: s.total, at: finishedAt, unreliable }));
}

function withoutRoundAnswers(struggle: ProfileStruggle): ProfileStruggle {
  const wrong = struggle.wrong.filter((w) => !fromRemovedRound(w.questionId));
  if (wrong.length === struggle.wrong.length) return struggle;
  return { ...struggle, wrong, misconceptions: [...new Set(wrong.flatMap((w) => (w.misconception ? [w.misconception] : [])))] };
}

function storedAi(ai: ProfileAi, grade: Grade): ProfileAi | undefined {
  const kept: ProfileAi = { ...ai };
  const written = ai.likelyCauses;
  if (written) {
    const value = Object.fromEntries(Object.entries(written.value).filter(([, text]) => !parentTextProblem(text, grade)));
    if (Object.keys(value).length) kept.likelyCauses = { ...written, value };
    else delete kept.likelyCauses;
  }
  return Object.keys(kept).length ? kept : undefined;
}
