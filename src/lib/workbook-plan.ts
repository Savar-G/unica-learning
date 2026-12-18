import {
  type DayDifficulty, type PageType, type PartKind, type PlanLevel, type Track, type StepRef,
  type SpacedReview, type FixItem, type PlannedPart, type PlannedPage, type DayKind, type PlannedDay,
  type RequiredTimeShortfall, type ReviewFallback, type PlanInput, type PlanResult,
} from "./workbook-plan-data";
export {
  type DayDifficulty, PAGE_TYPES, type PageType, PART_KINDS, type PartKind, type PlanStep, type PlanSkill,
  type PlanUnit, type PlanLevel, type Track, type StepRef, type SpacedReview, type UnresolvedMiss,
  type FixItem, type PlannedPart, type PlannedPage, type DayKind, type PlannedDay,
  type RequiredTimeShortfall, type ReviewFallback, type ProgressPlanInput, type WorkbookPlan,
  type PlanProfile, type PlanInstructions, type PlanInput, type PlanResult,
} from "./workbook-plan-data";
import { twoWaysOnStoriesPage } from "@/lib/workbook-early-levels";
import { BC_SKILL_MAP, curriculumOrder, worstFirst } from "@/lib/assessment";
import type { Curriculum, CurriculumLevel, Range } from "@/lib/workbook-curriculum";
import { sumTemplate, templateProblem } from "@/lib/workbook-step-items";
import type { InstructionOutcome } from "@/lib/workbook-instructions";

export function dayDifficulty(level: number, day: number): DayDifficulty {
  if (!Number.isInteger(level) || level < 1 || level > 30) throw new Error("A workbook level must be 1 to 30.");
  if (!Number.isInteger(day) || day < 1 || day > 10) throw new Error("A workbook day must be 1 to 10.");
  const top = level <= 3 ? 10 : level <= 6 ? 20 : level <= 9 ? 100 : level <= 12 ? 1000
    : level <= 15 ? 10_000 : level <= 18 ? 1_000_000 : 1_000_000_000;
  const rangeFraction = [.4, .45, .5, .6, .65, .7, .75, .85, .95, 1][day - 1];
  return { numberRange: { min: 0, max: Math.max(5, Math.ceil(top * rangeFraction)) }, rangeFraction,
    helpLevel: day <= 3 ? "pictures" : day <= 7 ? "new-ideas-only" : "none",
    difficulty: day <= 3 ? 1 : day <= 7 ? 2 : 3, storyShare: day <= 7 ? .2 : .4, maxMinutes: 30 };
}

export function planLevel(curriculum: Curriculum, levelId: string): PlanLevel | null {
  const level = curriculum.level(levelId);
  const skills = level && curriculum.levelSkills(level.id);
  if (!level || !skills) return null;
  const warmUp = (l: CurriculumLevel) => (curriculum.levelSkills(l.id) ?? []).filter((s) => s.delivery === "warm-up").map((s) => s.id);
  const fluencyFrom = [...curriculum.levels].filter((l) => l.number <= level.number).reverse().find((l) => warmUp(l).length > 0);
  return {
    number: level.number,
    workbooks: level.workbooks,
    pagesPerDay: { ...level.pagesPerDay },
    dailyMinutes: { ...level.dailyMinutes },
    lead: level.lead,
    reviewShare: level.reviewShare,
    units: level.units.map((code) => ({
      code,
      skills: skills.filter((s) => s.unit === code).map((s) => ({
        id: s.id,
        delivery: s.delivery,
        pages: s.pages,
        steps: (curriculum.skillSteps(s.id) ?? []).map((step) => ({ pages: step.pages, ...(step.templates?.length ? { sums: step.templates.some((t) => t.difficulty !== "hard" && !templateProblem(t, level.number) && sumTemplate(t)) } : {}) })),
      })),
    })),
    fluency: fluencyFrom ? warmUp(fluencyFrom) : [],
    skillLevels: Object.fromEntries(curriculum.levels.flatMap((l) => (curriculum.levelSkills(l.id) ?? []).map((s) => [s.id, l.number]))),
    codeReviewSteps: Object.fromEntries(curriculum.levels.filter(l => l.number < level.number).flatMap(l => (curriculum.levelSkills(l.id) ?? []).map(s => [s.id,
      (curriculum.skillSteps(s.id) ?? []).filter(step => step.templates?.length).map(step => step.number),
    ]))),
  };
}

const DAYS = 10;
const DAYS_A_WEEK = 5;
const LEVELS = 30;
export const DEFAULT_STEPS = 3;
export const NEW_STEPS_MAX = 8;
export const STEP_WINDOW = 3;
export const SPACED_INTERVALS = [2, 5, 15, 40] as const;
export const A_TO_B = { min: 1.5, max: 2.5 };
const FIX_IT_DAYS = 5;
const FIX_IT_PER_BOX = 3;
const FRIDAY_5_DAYS = [5, 10];
const MATH_IN_THE_WORLD_DAYS = [4, 9];
const PAUSE_WEEKS = 2;
const PAUSE_DAYS = 2;
const SUPPORT_WORKBOOKS = 2;
const MINI_TEST_DAY = 6;
const MINI_TEST_ITEMS = 5;
const UNIT_CHECK_ITEMS = 4;
const ALREADY_KNOW_IT_ITEMS = 6;
const TEST_DAY = 7;
const LIGHT_DAY = 8;
const LAST_START_DAY = { normal: 9, test: 6 };
const REVIEW_ITEMS_EACH = 2;
const FRIDAY_5_ITEMS = 5;
const HARDEST_AGAIN = 3;
const PARENT_ITEMS = { min: 6, max: 10 };

const ICONS_TO = 6;
const PARENT_LED_TO = 3;
const SOLVE_TWO_WAYS_FROM = 4;
const WARM_UP_FROM = 8;
const MIXED_SET_FROM = 10;
const UPPER_FROM = 19;

const REVIEW_PARTS = new Set<PartKind>([
  "warm-up", "in-your-head", "fix-it", "remember-these", "friday-5", "show-what-you-know", "level-test", "mini-test", "unit-check", "already-know-it",
]);

const STANDARDS = new Map(BC_SKILL_MAP.standards.map((s) => [s.code, s]));
const MAP_SKILLS = new Map(BC_SKILL_MAP.standards.flatMap((s) => s.skills.map((k, i) => [k.id, { skill: k, standard: s, position: i }] as const)));
const skillOrder = (a: string, b: string) => {
  const x = MAP_SKILLS.get(a)!;
  const y = MAP_SKILLS.get(b)!;
  return curriculumOrder(x.standard, y.standard) || x.position - y.position;
};

function prerequisites(id: string, seen = new Set<string>()): Set<string> {
  for (const r of MAP_SKILLS.get(id)?.skill.requires ?? []) {
    if (!seen.has(r)) {
      seen.add(r);
      prerequisites(r, seen);
    }
  }
  return seen;
}

export function nextReview(review: SpacedReview, day: number, passed: boolean): SpacedReview | null {
  const interval = passed ? review.interval + 1 : 0;
  if (interval >= SPACED_INTERVALS.length) return null;
  return { skill: review.skill, step: review.step, interval, due: day + SPACED_INTERVALS[interval] };
}

interface QueuedStep extends StepRef {
  pages: number;
}
interface Shape {
  type: PageType;
  role: string;
  parts: { kind: PartKind; track: Track | null }[];
}

const part = (kind: PartKind, items: number, over: Partial<PlannedPart> = {}): PlannedPart => ({
  kind, unit: null, step: null, skills: [], items, hints: true, ...over,
});
const stepRef = (s: StepRef): StepRef => ({ unit: s.unit, skill: s.skill, step: s.step });
const byDue = (a: SpacedReview, b: SpacedReview) => a.due - b.due || a.skill.localeCompare(b.skill) || a.step - b.step;
const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
const clamp = (v: number, r: Range) => Math.min(r.max, Math.max(r.min, v));
const tracksOf = (day: readonly Shape[]) => {
  const sum = (t: Track) => day.reduce((n, s) => n + s.parts.filter((p) => p.track === t).length / s.parts.length, 0);
  return { A: sum("A"), B: sum("B") };
};
const evenSteps = (pages: number, count: number) =>
  Array.from({ length: count }, (_, i) => Math.max(1, Math.floor(pages / count) + (i < pages % count ? 1 : 0)));

function progressProblem(input: PlanInput): string | null {
  try {
    const p = input.progress!, d = p.decision;
    const s = input.level.units.find(u => u.code === d.selection.unit)?.skills.find(s => s.id === d.selection.skill);
    const count = s?.steps.length ?? 0;
    if (p.version !== 1 || d.version !== 1 || !s || s.delivery !== "new-step" || !count
      || !Number.isSafeInteger(p.priorPassedSteps) || p.priorPassedSteps < 0 || p.priorPassedSteps > count
      || !Number.isInteger(d.selection.step) || d.selection.step < 1 || d.selection.step > count
      || d.target.unit !== d.selection.unit || d.target.skill !== d.selection.skill
      || !Number.isInteger(d.target.step) || d.target.step < 1 || d.target.step > count
      || !d.snapshotId?.trim() || !Number.isSafeInteger(d.cutoff) || d.cutoff < 0
      || d.curriculum.key !== "bc" || !d.curriculum.version?.trim()
      || Object.keys(d.passed).length !== 1 || !Object.hasOwn(d.passed, s.id)
      || d.passed[s.id] !== (input.passed[s.id] ?? 0)
      || !["complete", "insufficient-evidence"].includes(d.status)) return "invalid progress planning input";
    if ((input.progression ?? "steps") !== "steps") return "unsupported progress unit progression";
    const mastered = d.action === "advance" || d.action === "skill-complete";
    const expectedReason = { "advance": "mastered", "skill-complete": "mastered", "repeat-new-numbers": "practice",
      "repeat-check-work": "careless", "regress-represent": "conceptual", "retain-review": "unknown-cause",
      "retain-unfinished": "incomplete-sample", "change-approach": "repeat-cap" }[d.action];
    if (!expectedReason || d.reason !== expectedReason
      || (d.status === "insufficient-evidence") !== (d.action === "retain-unfinished")
      || d.passed[s.id] !== (mastered ? Math.max(p.priorPassedSteps, d.selection.step) : p.priorPassedSteps)
      || (mastered && d.selection.step > p.priorPassedSteps + 1)
      || d.target.step !== (d.action === "advance" ? d.selection.step + 1 : d.action === "regress-represent" ? Math.max(1, d.selection.step - 1) : d.selection.step)
      || (d.action === "skill-complete" && (d.selection.step !== count || d.passed[s.id] !== count))
      || (d.action === "advance" && (d.selection.step >= count || d.target.step !== d.passed[s.id] + 1))) return "inconsistent progress target or mastery";
    const another = d.action === "regress-represent" || d.action === "change-approach";
    if (!d.representation.current?.trim() || d.representation.request !== (another ? "another" : "keep")
      || d.representation.maya !== (d.action === "change-approach") || d.parentFollowUp !== (d.action === "change-approach")
      || d.repeatIncrement !== (d.action === "repeat-new-numbers" || d.action === "repeat-check-work" ? 1 : 0)
      || !Array.isArray(d.focusedPractice)) return "inconsistent progress intent";
    const standard = MAP_SKILLS.get(s.id)?.standard;
    if (standard?.code !== d.selection.unit || (standard.grade > input.grade
      && !input.profile.standards.some(s => s.code === standard.code && s.status === "secure"))) return "unsupported progress school scope";
    return null;
  } catch { return "invalid progress planning input"; }
}

export function planWorkbook(input: PlanInput): PlanResult {
  if (input.previewDecisions !== undefined && (!Array.isArray(input.previewDecisions)
    || input.previewDecisions.some(p => !p?.decision?.selection || !p.decision.curriculum))) {
    return { ok: false, reason: "invalid progress planning input" };
  }
  if (input.previewDecisions?.length === 1 && !input.progress) {
    const { previewDecisions, ...rest } = input;
    return planWith({ ...rest, progress: previewDecisions[0] }, []);
  }
  return planWith(input, []);
}

function planWith(input: PlanInput, carried: readonly InstructionOutcome[]): PlanResult {
  if (input.progress !== undefined) {
    const problem = progressProblem(input);
    if (problem) return { ok: false, reason: problem };
  }
  if (input.previewDecisions !== undefined) {
    const ps = input.previewDecisions;
    if (input.progress || !Array.isArray(ps) || ps.length < 2 || ps.length > 100
      || ps.some(p => !p?.decision?.selection || !p.decision.curriculum)
      || new Set(ps.map(p => p.decision.selection.skill)).size !== ps.length
      || ps.some(p => p.decision.snapshotId !== ps[0].decision.snapshotId || p.decision.cutoff !== ps[0].decision.cutoff
        || p.decision.curriculum.key !== ps[0].decision.curriculum.key || p.decision.curriculum.version !== ps[0].decision.curriculum.version)) {
      return { ok: false, reason: "invalid progress planning input" };
    }
    for (const p of ps) {
      const problem = progressProblem({ ...input, progress: p });
      if (problem) return { ok: false, reason: problem };
    }
  }
  const progress = input.progress?.decision;
  const decisions = input.previewDecisions?.map(p => p.decision) ?? (progress ? [progress] : []);
  const held = new Map(decisions.filter(d => d.action !== "advance" && d.action !== "skill-complete").map(d => [d.selection.skill, d.target]));
  const { level } = input;
  if (!Number.isInteger(level.number) || level.number < 1 || level.number > LEVELS) return { ok: false, reason: "the level is not U1 to U30" };
  const levelSkills = level.units.flatMap((u) => u.skills.map((s) => ({ ...s, unit: u.code })));
  if (levelSkills.length === 0) return { ok: false, reason: "the level has no skills" };
  const named = [
    ...levelSkills.map((s) => s.id), ...level.fluency, ...input.misses.map((m) => m.skill),
    ...input.reviews.map((r) => r.skill), ...input.missedReviews.map((r) => r.skill),
  ];
  const unknown = named.find((id) => !MAP_SKILLS.has(id));
  if (unknown) return { ok: false, reason: `${unknown} is not a skill of the BC skill map` };
  const outside = Object.keys(input.passed).find((id) => !levelSkills.some((s) => s.id === id));
  if (outside) return { ok: false, reason: `${outside} is not a skill of this level` };
  const notCount = Object.entries(input.passed).find(([, v]) => !isCount(v));
  if (notCount) return { ok: false, reason: `the steps passed of ${notCount[0]} is not a whole number` };
  if (!Number.isInteger(input.workbook.number) || input.workbook.number < 1) return { ok: false, reason: "the workbook number is not 1 or more" };
  if (!isCount(input.workbook.inLevel)) return { ok: false, reason: "the workbooks before in the level is not a whole number" };
  if (!isCount(input.pausedWeeks)) return { ok: false, reason: "the weeks paused is not a whole number" };
  if (input.support !== null && !STANDARDS.has(input.support)) return { ok: false, reason: `${input.support} is not a BC standard` };
  const notUnit = input.unassessedUnits.find((code) => !STANDARDS.has(code));
  if (notUnit) return { ok: false, reason: `${notUnit} is not a BC standard` };

  const n = level.number;
  const personal = input.personal?.hasAssessment ? input.personal : undefined;
  const parentLed = n <= PARENT_LED_TO;
  const sixPages = n >= UPPER_FROM;
  const instructions = n <= ICONS_TO ? "icons" : "text";
  const pageType = (type: PageType): PageType => (parentLed ? "parent-led" : type);
  const levelGrade = Math.max(...levelSkills.map((s) => MAP_SKILLS.get(s.id)!.standard.grade));
  const levelIds = new Set(levelSkills.map((s) => s.id));
  const firstWorkbook = input.workbook.number === 1;

  const status = new Map(input.profile.standards.map((s) => [s.code, s.status]));
  const weak = new Map((personal?.weak ?? []).filter(s => s.grade <= input.grade && !s.aboveGrade && s.status !== "secure").map(s => [s.code, s]));
  const weakRank = (code: string) => !weak.has(code) ? 2 : weak.get(code)!.certainty === "clear" ? 0 : 1;
  const tie = (codes: readonly string[], code: string) => codes.includes(code) ? codes.indexOf(code) : codes.length;
  const personalOrder = (a: string, b: string) => weakRank(a) - weakRank(b)
    || (weak.has(a) && weak.has(b) ? tie(personal?.soft.weakOrder ?? [], a) - tie(personal?.soft.weakOrder ?? [], b) : 0);
  const standardOf = (skill: string) => MAP_SKILLS.get(skill)!.standard;
  const eligible = (skill: string) => standardOf(skill).grade <= input.grade || status.get(standardOf(skill).code) === "secure";
  const standards = input.profile.standards
    .flatMap((s) => {
      const known = STANDARDS.get(s.code);
      return known ? [{ ...s, grade: known.grade, skills: known.skills.map((k) => k.id) }] : [];
    })
    .filter((s) => (s.status === "secure" || s.grade <= input.grade) && s.grade <= levelGrade)
    .sort(worstFirst);

  const unitCodes = new Set(level.units.map((u) => u.code));
  const unassessedAll = new Set(input.unassessedUnits.filter((code) => unitCodes.has(code)));
  const checksSkipped = [...new Set(input.unassessedUnits.filter((code) => !unassessedAll.has(code)))];
  const clearSecure = firstWorkbook ? level.units.filter((u) => status.get(u.code) === "secure" && !unassessedAll.has(u.code) && !parentLed).map((u) => u.code) : [];

  const ins = input.instructions;
  const outcomes: InstructionOutcome[] = [...carried];
  const taughtUnits = new Set(levelSkills.filter((s) => s.delivery !== "warm-up").map((s) => s.unit));
  const ofLevel = (section: "teach-more" | "teach-less", codes: readonly string[], other: readonly string[]) => [...new Set(codes)].filter((code) => {
    const note = other.includes(code) ? "It is set in both Teach more and Teach less."
      : !unitCodes.has(code) ? `It is not a unit of this book's level, U${n}.`
      : !taughtUnits.has(code) ? "It is practised in the daily warm-up. It has no steps to teach."
      : section === "teach-less" && parentLed ? "Kindergarten levels keep every unit and its Already know it? check."
      : null;
    if (note) outcomes.push({ section, value: code, applied: false, note });
    return !note;
  });
  const teachMore = new Set(ofLevel("teach-more", ins?.teachMore ?? [], ins?.teachLess ?? []));
  let teachLess = new Set(ofLevel("teach-less", ins?.teachLess ?? [], ins?.teachMore ?? []).filter((code) => {
    if (outcomes.some((o) => o.section === "teach-less" && o.value === code)) return false;
    const known = (personal && (status.get(code) === "secure" || ins?.securePerTest?.includes(code))) || levelSkills.some((s) => s.unit === code && (input.passed[s.id] ?? 0) > 0);
    if (!known) outcomes.push({ section: "teach-less", value: code, applied: false,
      note: "Not taught yet, and the test did not find it secure, so there is nothing to review. It is taught as usual." });
    return known;
  }));
  let secureUnits = [...new Set([...clearSecure.filter((code) => !teachMore.has(code)), ...teachLess])];

  const steps = (input.progression ?? "steps") === "steps";
  const taught = levelSkills.filter((s) => s.delivery !== "warm-up");
  const stepCount = (s: (typeof levelSkills)[number]) => s.steps.length > 0 ? s.steps.length : s.delivery === "activity" ? 1 : DEFAULT_STEPS;
  const stepsLeft = () => {
    const remaining = new Map<string, QueuedStep[]>();
    for (const s of taught) {
      const heldStep = held.get(s.id);
      if (heldStep) {
        remaining.set(s.unit, [...(remaining.get(s.unit) ?? []), { ...heldStep, pages: s.steps[heldStep.step - 1].pages }]);
        continue;
      }
      if (secureUnits.includes(s.unit)) continue;
      if (s.delivery === "activity" && steps) {
        if ((input.passed[s.id] ?? 0) < stepCount(s)) remaining.set(s.unit, [...(remaining.get(s.unit) ?? []), { unit: s.unit, skill: s.id, step: stepCount(s), pages: 1 }]);
        continue;
      }
      const pages = s.delivery === "activity" ? [1] : s.steps.length > 0 ? s.steps.map((x) => Math.max(1, x.pages)) : evenSteps(s.pages, DEFAULT_STEPS);
      for (let step = Math.min(input.passed[s.id] ?? 0, pages.length) + 1; step <= pages.length; step++) {
        remaining.set(s.unit, [...(remaining.get(s.unit) ?? []), { unit: s.unit, skill: s.id, step, pages: pages[step - 1] }]);
      }
    }
    return remaining;
  };
  let remaining = stepsLeft();
  if (teachLess.size && remaining.size === 0) {
    secureUnits = clearSecure.filter((code) => !teachMore.has(code));
    const before = stepsLeft();
    if (before.size > 0) {
      for (const code of teachLess) outcomes.push({ section: "teach-less", value: code, applied: false, note: "It would leave nothing to teach in this book." });
      teachLess = new Set();
      remaining = before;
    } else secureUnits = [...new Set([...secureUnits, ...teachLess])];
  }
  const unassessed = new Set([...unassessedAll].filter((code) => !teachLess.has(code)));
  let unitsLeft = level.units.map((u) => u.code).filter((code) => remaining.has(code));
  if (personal || teachMore.size) {
    const pending = [...unitsLeft].sort((a, b) => Number(!teachMore.has(a)) - Number(!teachMore.has(b)) || personalOrder(a, b));
    unitsLeft = [];
    while (pending.length) {
      const at = pending.findIndex(code => !(remaining.get(code) ?? []).some(s => pending.some(other => other !== code && (remaining.get(other) ?? []).some(r => prerequisites(s.skill).has(r.skill)))));
      if (at < 0) return { ok: false, reason: "the remaining units have a prerequisite cycle" };
      unitsLeft.push(pending.splice(at, 1)[0]);
    }
  }
  const testWorkbook = decisions.some(d => d.action !== "skill-complete") ? false
    : unitsLeft.length === 0 || input.workbook.inLevel >= level.workbooks + 2;
  const support = input.support !== null && input.workbook.inLevel < SUPPORT_WORKBOOKS ? input.support : null;

  const skillsOfUnit = (code: string) => taught.filter((s) => s.unit === code).map((s) => s.id);
  const needs = (code: string, others: readonly string[]) => skillsOfUnit(code).some((id) => others.some((o) => prerequisites(id).has(o)));
  const firstA = unitsLeft[0];
  const unitB = steps || firstA === undefined || testWorkbook || support ? null : unitsLeft.slice(1).find((code) => !needs(code, skillsOfUnit(firstA))) ?? null;
  const unitsA: string[] = [];
  for (const code of unitsLeft) {
    if (code === unitB) continue;
    if (unitB && needs(unitB, skillsOfUnit(code))) break;
    unitsA.push(code);
  }
  const queue: Record<Track, QueuedStep[]> = { A: unitsA.flatMap((code) => remaining.get(code)!), B: unitB ? remaining.get(unitB)! : [] };

  const fixSkills = firstWorkbook ? [] : [...new Set([...input.misses.map((m) => m.skill), ...input.missedReviews.map((r) => r.skill)])].filter(eligible).sort(skillOrder);
  const fixable = fixSkills.slice(0, FIX_IT_DAYS * FIX_IT_PER_BOX);
  const fixItLater = fixSkills.slice(FIX_IT_DAYS * FIX_IT_PER_BOX);
  const boxOn = (day: number) => fixable.filter((_, i) => (i % FIX_IT_DAYS) + 1 === day);
  const fixItem = (skill: string): FixItem => {
    const misses = input.misses.filter((m) => m.skill === skill);
    return {
      skill,
      standard: standardOf(skill).code,
      mistakes: [...new Set(misses.flatMap((m) => m.mistake ?? []))],
      stuckSteps: [...new Set(misses.flatMap((m) => m.stuckStep ?? []))],
      avoid: { questions: misses.map((m) => m.question), events: misses.map((m) => m.event) },
      reviews: input.missedReviews.filter((r) => r.skill === skill).map((r) => ({ step: r.step, interval: r.interval })).sort((a, b) => a.step - b.step),
    };
  };

  const paused = input.pausedWeeks >= PAUSE_WEEKS;
  const kinds = Array.from({ length: DAYS }, (_, i): DayKind => {
    const day = i + 1;
    if (testWorkbook && day === TEST_DAY) return "test";
    if (testWorkbook && day === LIGHT_DAY) return "light";
    if (testWorkbook && day > LIGHT_DAY) return "mixed";
    return paused && day <= PAUSE_DAYS ? "remember" : "teach";
  });

  const checkDays = kinds.flatMap((k, i) => (k === "teach" || k === "remember" ? [i + 1] : []));
  const knowItUnits = firstWorkbook && parentLed ? level.units.map((u) => u.code) : [];
  const unitChecks = firstWorkbook && !parentLed
    ? level.units.map((u) => u.code).filter((code) => unassessed.has(code))
    : [];
  const teachDays = kinds.flatMap((k, i) => (k === "teach" ? [i + 1] : []));
  const knowItOn = (day: number) => knowItUnits[teachDays.indexOf(day)] ?? null;
  const checksOn = (day: number) => unitChecks.filter((_, i) => checkDays[i % checkDays.length] === day);

  const T = (kind: PartKind, track: Track | null = null) => ({ kind, track });
  const bOn = unitB !== null;
  const firstPage = (day: number): Shape => {
    const fixIt = boxOn(day).length > 0 ? [T("fix-it")] : [];
    return n >= WARM_UP_FROM
      ? { type: "warm-up", role: "first", parts: [T("warm-up"), ...fixIt] }
      : { type: pageType("remember-these"), role: "first", parts: [T("remember-these"), ...fixIt] };
  };
  const bDay = (day: number) => bOn && kinds[day - 1] === "teach";
  const challengeTrack = (day: number): Track => (bDay(day) ? "B" : "A");
  const reviewPage = (day: number): Shape => {
    const friday = FRIDAY_5_DAYS.includes(day);
    const second: PartKind = friday ? "friday-5" : n >= MIXED_SET_FROM ? "mixed-set" : "picture-stories";
    const type: PageType = friday ? "friday-5" : n >= MIXED_SET_FROM ? "remember-these-mixed-set" : "remember-these";
    const challenge = sixPages || parentLed ? [T("challenge", challengeTrack(day))] : [];
    const checks = checksOn(day).map(() => T("unit-check"));
    return { type: pageType(type), role: "review", parts: [T("remember-these"), T(second), ...challenge, ...checks] };
  };
  const challengePage = (day: number): Shape => ({ type: pageType("challenge"), role: "challenge", parts: [T("challenge", challengeTrack(day))] });
  const reviewOnly = (role: string): Shape => ({ type: pageType("remember-these"), role, parts: [T("remember-these")] });
  const newIdea = (track: Track) => [...(sixPages ? [T("try-first", track)] : []), T("new-idea", track), T("spot-the-error", track)];
  const twoWays = n >= SOLVE_TWO_WAYS_FROM ? [T("solve-it-two-ways", "A"), T("spot-the-error", "A")] : [];
  const teachDay = (day: number, startsA: boolean, startsB: boolean, extras: Set<string>): Shape[] => {
    const world = sixPages && MATH_IN_THE_WORLD_DAYS.includes(day);
    const second: Shape | null =
      day === DAYS ? { type: pageType("show-what-you-know"), role: "second", parts: [T("show-what-you-know")] }
      : startsA ? { type: pageType("new-idea"), role: "second", parts: newIdea("A") }
      : parentLed ? null
      : { type: "practice", role: "second", parts: [T("practice", "A"), ...(world ? twoWays : [])] };
    const practice: Shape = world
      ? { type: "math-in-the-world", role: "practice", parts: [T("math-in-the-world", "A")] }
      : { type: pageType("practice"), role: "practice", parts: [T("practice", "A"), ...(sixPages ? twoWays : [])] };
    const twoWaysHere = !parentLed && !sixPages && twoWaysOnStoriesPage(n);
    const story: Shape = {
      type: pageType("word-problems"), role: "story",
      parts: [T(parentLed ? "picture-stories" : "word-problems", "A"), ...(world && second?.type !== "practice" || twoWaysHere ? twoWays.slice(0, 1) : [])],
    };
    const slot: Shape = support
      ? input.workbook.inLevel === SUPPORT_WORKBOOKS - 1 && day === MINI_TEST_DAY
        ? { type: pageType("remember-these"), role: "slot", parts: [T("mini-test"), ...(parentLed ? [T("remember-these")] : [])] }
        : reviewOnly("slot")
      : bOn ? { type: pageType("unit-b"), role: "slot", parts: [...(startsB ? newIdea("B") : []), T("practice", "B")] }
      : steps && !parentLed ? { type: "practice", role: "slot", parts: [T("practice", "A")] }
      : reviewOnly("slot");
    const knowIt = knowItOn(day);
    if (knowIt) {
      const check = (page: number): Shape => ({ type: "parent-led", role: `check-${page}`, parts: [T("already-know-it")] });
      const shared: Shape = { ...practice, parts: [...practice.parts, T("picture-stories", "A")] };
      const teachA = startsA && second ? [second, shared] : [practice, story];
      return [check(1), check(2), ...teachA, slot, reviewPage(day)]
        .map((s) => (extras.has(`${day}:${s.role}`) ? { ...s, parts: [...s.parts, T("remember-these")] } : s));
    }
    const pages: (Shape | null)[] = parentLed || sixPages
      ? [firstPage(day), second, practice, story, slot, reviewPage(day)]
      : [firstPage(day), second, practice, { type: "practice-2", role: "practice-2", parts: [T("practice", "A"), ...(twoWaysHere ? twoWays.slice(1) : twoWays)] }, story, slot, reviewPage(day), challengePage(day)];
    return pages.filter((s): s is Shape => s !== null).map((s) => (extras.has(`${day}:${s.role}`) ? { ...s, parts: [...s.parts, T("remember-these")] } : s));
  };
  const rememberDay = (day: number): Shape[] => {
    const tail = sixPages || parentLed ? [reviewPage(day)] : [reviewPage(day), challengePage(day)];
    const count = parentLed ? level.pagesPerDay.min + 1 : level.pagesPerDay.max;
    const reviews = Array.from({ length: count - 1 - tail.length }, (_, i) => reviewOnly(`review-${i}`));
    if (support) reviews[reviews.length - 1] = reviewOnly("slot");
    return [firstPage(day), ...reviews, ...tail];
  };
  const levelTestDay = (): Shape[] =>
    Array.from({ length: parentLed ? level.pagesPerDay.min : level.pagesPerDay.max }, (_, i): Shape => ({ type: pageType("level-test"), role: `test-${i}`, parts: [T("level-test")] }));
  const lightDay = (day: number): Shape[] => {
    const count = Math.max(Math.ceil(level.pagesPerDay.max / 2), parentLed ? level.pagesPerDay.min : 0);
    return [firstPage(day), ...Array.from({ length: count - 2 }, (_, i) => reviewOnly(`review-${i}`)), { ...challengePage(day), parts: [T("remember-these"), T("challenge", "A")] }];
  };

  const extras = new Set<string>();
  const shapesFor = (starts: Record<Track, Set<number>>) =>
    kinds.map((k, i) => {
      const day = i + 1;
      if (k === "test") return levelTestDay();
      if (k === "light") return lightDay(day);
      if (k === "remember") return rememberDay(day);
      return teachDay(day, starts.A.has(day), starts.B.has(day), extras);
    });

  const lastStart = testWorkbook ? LAST_START_DAY.test : LAST_START_DAY.normal;
  const simulate = () => {
    const starts: (StepRef & { day: number; track: Track })[] = [];
    const current: Record<Track, { step: QueuedStep; left: number } | null> = { A: null, B: null };
    const next: Record<Track, number> = { A: 0, B: 0 };
    const stepOn: Record<Track, (QueuedStep | null)[]> = { A: [], B: [] };
    const startDays: Record<Track, Set<number>> = { A: new Set(), B: new Set() };
    const bySkill = new Map<string, QueuedStep[]>();
    for (const q of queue.A) bySkill.set(q.skill, [...(bySkill.get(q.skill) ?? []), q]);
    const order = [...bySkill.keys()];
    const taken = new Map<string, number>();
    const lastDay = new Map<string, number>();
    const done = (skill: string, day: number) => {
      if (held.has(skill)) return false;
      const list = bySkill.get(skill);
      if (!list) return true;
      return (taken.get(skill) ?? 0) >= list.length && (lastDay.get(skill) ?? 0) < day;
    };
    const ready = (skill: string, day: number) => (!input.previewDecisions || ![...prerequisites(skill)].some(r => held.has(r)))
      && (MAP_SKILLS.get(skill)?.skill.requires ?? []).every((r) => !levelIds.has(r) || done(r, day));
    const nextStep = (day: number): QueuedStep | null => {
      const window = order.filter((k) => (held.has(k) || (taken.get(k) ?? 0) < bySkill.get(k)!.length) && ready(k, day)).slice(0, STEP_WINDOW);
      const pick = [...window].sort((a, b) => (lastDay.get(a) ?? 0) - (lastDay.get(b) ?? 0) || order.indexOf(a) - order.indexOf(b))[0];
      if (!pick) return null;
      const step = bySkill.get(pick)![held.has(pick) ? 0 : taken.get(pick) ?? 0];
      taken.set(pick, (taken.get(pick) ?? 0) + 1);
      lastDay.set(pick, day);
      return step;
    };
    for (let day = 1; day <= DAYS; day++) {
      const teaching = kinds[day - 1] === "teach";
      if (steps) {
        const step = teaching && day <= lastStart ? nextStep(day) : null;
        if (step) {
          current.A = { step, left: step.pages };
          if (!held.has(step.skill) || !starts.some(s => s.skill === step.skill)) {
            starts.push({ ...stepRef(step), day, track: "A" });
            startDays.A.add(day);
          }
        } else if (teaching && starts.length) {
          const deepest = [...starts].sort((x, y) => y.step - x.step || y.day - x.day)[0];
          current.A = { step: queue.A.find((q) => q.skill === deepest.skill && q.step === deepest.step)!, left: 0 };
        }
        stepOn.A[day - 1] = teaching ? current.A?.step ?? null : null;
        stepOn.B[day - 1] = null;
        continue;
      }
      for (const track of ["A", "B"] as const) {
        const cur = current[track];
        const canStart = teaching && day <= lastStart && (steps || starts.length < NEW_STEPS_MAX) && next[track] < queue[track].length;
        if (canStart && (steps || cur === null || cur.left <= 0) && (track === "A" || bDay(day))) {
          const step = queue[track][next[track]++];
          current[track] = { step, left: step.pages };
          starts.push({ ...stepRef(step), day, track });
          startDays[track].add(day);
        }
        stepOn[track][day - 1] = teaching ? current[track]?.step ?? null : null;
        const spent = shapesFor(startDays)[day - 1].filter((s) => s.role !== "challenge" && s.parts.some((p) => p.track === track && p.kind !== "challenge")).length;
        if (current[track] && teaching) current[track]!.left -= spent;
      }
    }
    return { starts, startDays, stepOn };
  };

  const weightOf = (s: Shape) => s.parts.filter((p) => REVIEW_PARTS.has(p.kind)).length / s.parts.length;
  const shareOf = (all: Shape[][]) => all.flat().reduce((sum, s) => sum + weightOf(s), 0) / all.flat().length;
  const roles = parentLed || sixPages ? ["practice", "story"] : ["practice-2", "story", "challenge"];
  let sim = simulate();
  for (let day = DAYS; day >= 1 && shareOf(shapesFor(sim.startDays)) < level.reviewShare; day--) {
    if (kinds[day - 1] !== "teach") continue;
    for (const role of roles) {
      if (shareOf(shapesFor(sim.startDays)) >= level.reviewShare) break;
      const page = shapesFor(sim.startDays)[day - 1].find((s) => s.role === role);
      if (!page || page.type === "math-in-the-world") continue;
      extras.add(`${day}:${role}`);
      const { A, B } = tracksOf(shapesFor(sim.startDays)[day - 1]);
      if (B > 0 && (A / B < A_TO_B.min || A / B > A_TO_B.max)) extras.delete(`${day}:${role}`);
    }
  }
  sim = simulate();
  const shapes = shapesFor(sim.startDays);
  const weakPractice = new Map<number, StepRef>();
  if (personal || teachMore.size) for (const code of new Set([...teachMore, ...(personal ? weak.keys() : [])])) {
    const first = sim.starts.find(s => s.unit === code);
    if (!first) continue;
    const story = shapes[first.day - 1].find(s => s.role === "story");
    if (story) {
      story.type = pageType("practice");
      story.role = "weak-practice";
      story.parts = [T("practice", first.track)];
      weakPractice.set(first.day, stepRef(first));
    }
  }
  const below = (code: string) => (STANDARDS.get(code)?.skills ?? []).map(s => s.id).filter(id => {
    const at = level.skillLevels?.[id];
    return at !== undefined ? at < n : standardOf(id).grade < levelGrade;
  });
  const checkOf = (code: string) => {
    const skills = below(code);
    return skills.length ? [{ unit: code, skills }] : [];
  };
  const earlyBelow = personal ? personal.earlyWeak.filter(s => weak.has(s.code)).flatMap(s => checkOf(s.code)) : [];
  const lowerGaps = personal && ins?.weakBelowChecks ? personal.clearlyWeak.filter(s => weak.has(s.code)).flatMap(s => checkOf(s.code)) : [];
  const lessChecks = [...teachLess].map(code => ({ unit: code, skills: taught.filter(s => s.unit === code).map(s => s.id) })).filter(c => c.skills.length);
  const reviewAdds = [...new Set(ins?.addReview ?? [])].flatMap(code => {
    const known = STANDARDS.get(code);
    const note = !known ? "It is not a BC topic."
      : !personal ? "It needs a finished assessment: review checks come from the test's results."
      : [...earlyBelow, ...lowerGaps].some(c => c.unit === code) ? null
      : below(code).length === 0 ? `It is taught in this book's level, U${n}, or later, so it cannot be review here.`
      : known.grade > input.grade && status.get(code) !== "secure" ? "It is above the school grade and not secure, so it is never review." : null;
    if (note) outcomes.push({ section: "add-review", value: code, applied: false, note });
    if (note || [...earlyBelow, ...lowerGaps].some(c => c.unit === code)) return [];
    return checkOf(code);
  });
  const secureBelow = new Set((personal?.secure ?? []).flatMap(s => below(s.code)));

  const rememberItems = (shape: Shape) => {
    const alone = shape.parts.length === 1;
    if (shape.role === "review") return parentLed ? (shape.parts.some((p) => p.kind === "friday-5") ? 4 : 6) : sixPages ? 6 : 8;
    if (shape.role === "first") return parentLed ? 6 : 8;
    if (alone) return 8;
    return parentLed ? (shape.role === "challenge" ? 6 : 2) : 4;
  };
  const room = shapes.map((day) => day.reduce((sum, s) => sum + (s.parts.some((p) => p.kind === "remember-these") && !(s.role === "slot" && support) ? rememberItems(s) / REVIEW_ITEMS_EACH : 0), 0));
  const fits = (count: number) => count <= FRIDAY_5_ITEMS && [2, 3, 4].every(day => room[day - 1] >= count);
  const most = Math.min(FRIDAY_5_ITEMS, ...[2, 3, 4].map(day => room[day - 1]));
  const noRoom = `No room: Days 2 to 4 and the Friday 5 hold at most ${Math.max(0, most)} topic checks.`;
  while (!fits(earlyBelow.length + lowerGaps.length + lessChecks.length + reviewAdds.length) && reviewAdds.length) outcomes.push({ section: "add-review", value: reviewAdds.pop()!.unit, applied: false, note: noRoom });
  const lessNoRoom = new Set<string>();
  while (!fits(earlyBelow.length + lowerGaps.length + lessChecks.length) && lessChecks.length) lessNoRoom.add(lessChecks.pop()!.unit);
  while (!fits(earlyBelow.length + lowerGaps.length) && lowerGaps.length) outcomes.push({ section: "start-level", value: lowerGaps.pop()!.unit, applied: false, note: `A weak topic below the chosen start is not checked. ${noRoom}` });
  earlyBelow.push(...lowerGaps, ...lessChecks, ...reviewAdds);
  if (earlyBelow.length && [2, 3, 4].some(day => room[day - 1] < earlyBelow.length)) return { ok: false, reason: "the early weak checks exceed the day's review room" };
  if (earlyBelow.length > FRIDAY_5_ITEMS) return { ok: false, reason: "the early weak checks exceed the Friday 5" };
  for (const day of [2, 3, 4]) room[day - 1] -= earlyBelow.length;
  const placed: SpacedReview[] = [];
  const reviewsAfter: SpacedReview[] = [];
  const reviewsSkipped: SpacedReview[] = [];
  const place = (review: SpacedReview) => {
    let due = Math.max(1, review.due);
    while (due <= DAYS && placed.filter((r) => r.due === due).length >= room[due - 1]) due++;
    if (due > DAYS) reviewsAfter.push({ ...review, due: Math.max(1, review.due - DAYS) });
    else placed.push({ ...review, due });
  };
  for (const r of [...input.reviews].sort(byDue)) {
    if (eligible(r.skill)) place(r);
    else reviewsSkipped.push(r);
  }
  for (const s of earlyBelow) for (const skill of s.skills) {
    if (!input.reviews.some(r => r.skill === skill)) place({ skill, step: 1, interval: 0, due: 2 });
  }
  for (const skill of secureBelow) if (!input.reviews.some(r => r.skill === skill)) place({ skill, step: 1, interval: 2, due: 15 });
  for (const track of ["A", "B"] as const) {
    const mine = sim.starts.filter((s) => s.track === track);
    mine.forEach((s, i) => place({ skill: s.skill, step: s.step, interval: 0, due: (weak.has(s.unit) ? s.day : (mine[i + 1]?.day ?? DAYS + 1) - 1) + SPACED_INTERVALS[0] }));
  }

  const teachSkills = taught.map((s) => s.id);
  const passedSkills = teachSkills.filter((id) => (input.passed[id] ?? 0) > 0);
  const buildsOn = [...new Set(levelSkills.flatMap((s) => MAP_SKILLS.get(s.id)!.skill.requires.filter((r) => !levelIds.has(r))))].filter(eligible).sort(skillOrder);
  const everyUnit = testWorkbook ? level.units.map((u) => u.skills[0]?.id).filter((x): x is string => !!x) : [];
  const filler = [...new Set([
    ...everyUnit,
    ...standards.flatMap((s) => s.skills.filter((id) => !levelIds.has(id) || passedSkills.includes(id)).slice(0, 1)),
    ...levelSkills.filter((s) => secureUnits.includes(s.unit)).map((s) => s.id),
    ...passedSkills,
    ...buildsOn,
  ])];
  const earlier = filler.length > 0 ? filler : level.units.map((u) => u.skills[0]?.id).filter((x): x is string => !!x);
  const stepsBefore = (day: number) => sim.starts.filter((s) => s.day < day).map((s) => s.skill);
  const supportSkills = support ? STANDARDS.get(support)!.skills.map((k) => k.id) : [];
  const taughtStep = (skill: string, day: number) => Math.max(input.passed[skill] ?? 0,
    ...decisions.filter(d => d.selection.skill === skill).map(d => d.selection.step),
    ...sim.starts.filter(s => s.skill === skill && s.day < day).map(s => s.step),
    ...[...input.reviews, ...input.missedReviews].filter(r => r.skill === skill).map(r => r.step));
  const personalReviewStep = (skill: string, day: number): number | undefined => {
    const at = level.skillLevels?.[skill];
    if (at === undefined || at > n) return undefined;
    const taught = taughtStep(skill, day);
    const own = levelSkills.find(s => s.id === skill);
    if (taught > 0) return own ? Math.min(taught, stepCount(own)) : taught;
    if (own && teachLess.has(own.unit)) return 1;
    return at < n ? level.codeReviewSteps?.[skill]?.at(-1) : undefined;
  };
  const rememberAllowed = (skill: string, day: number) => (!personal || personalReviewStep(skill, day) !== undefined)
    && (!secureBelow.has(skill) || placed.some(r => r.skill === skill && r.due <= day));
  const storyPrerequisites = personal ? earlier.filter(skill => {
    const at = level.skillLevels?.[skill];
    return at !== undefined && at < n && personalReviewStep(skill, 1) !== undefined;
  }).map(skill => ({ skill, step: personalReviewStep(skill, 1)! })) : [];

  const days = shapes.map((dayShapes, i): PlannedDay => {
    const day = i + 1;
    const kind = kinds[i];
    const stepOf = (track: Track) => sim.stepOn[track][i];
    const unitPart = (partKind: PartKind, track: Track, items: number, extra: Partial<PlannedPart> = {}): PlannedPart => {
      if (kind === "mixed") return part(partKind, items, { skills: teachSkills, ...extra });
      const own = stepOf(track);
      const step = own ?? stepOf("A");
      return part(partKind, items, {
        unit: step ? (own ? track : "A") : null,
        step: step && stepRef(step),
        skills: step ? [step.skill] : passedSkills.length > 0 ? passedSkills.slice(-1) : earlier.slice(0, 1),
        ...extra,
      });
    };
    const dueHere = placed.filter((r) => r.due === day);
    const turn = (day * 3) % Math.max(1, earlier.length);
    const turned = [...new Set([...everyUnit, ...earlier.slice(turn), ...earlier.slice(0, turn)])];
    const rememberTurned = personal ? turned.filter(skill => rememberAllowed(skill, day)) : turned;
    let used = 0;
    let fillAt = 0;
    let checkAt = 0;
    const pagesOut = dayShapes.map((shape, p): PlannedPage => {
      const out = shape.parts.map(({ kind: k, track }, idx): PlannedPart => {
        const t = track ?? "A";
        switch (k) {
          case "warm-up": {
            const facts = n < MIXED_SET_FROM ? 8 : boxOn(day).length > 0 ? 15 : sixPages ? 27 : 30;
            return part(k, facts, { skills: [...level.fluency] });
          }
          case "in-your-head": return part(k, 1, { skills: [...level.fluency] });
          case "fix-it": {
            const box = boxOn(day);
            return part(k, box.length, { skills: [...box], fixIt: box.map(fixItem) });
          }
          case "remember-these": {
            const items = rememberItems(shape);
            if (shape.role === "slot" && support) return part(k, items, { skills: supportSkills });
            const slots = items / REVIEW_ITEMS_EACH;
            const checks = [2, 3, 4].includes(day) ? earlyBelow.slice(checkAt, checkAt + slots) : [];
            checkAt += checks.length;
            const reviews = dueHere.slice(used, used + slots - checks.length);
            used += reviews.length;
            const fill = rememberTurned.length === 0 ? [] : Array.from({ length: slots - reviews.length - checks.length }, () => rememberTurned[fillAt++ % rememberTurned.length]);
            return part(k, items, {
              skills: [...new Set([...checks.flatMap(c => c.skills), ...reviews.map((r) => r.skill), ...fill])],
              reviews: reviews.map((r) => ({ skill: r.skill, step: r.step, interval: r.interval })),
              ...(checks.length ? { weakChecks: checks.map(c => ({ ...c, items: 2 })) } : {}),
            });
          }
          case "try-first": return unitPart(k, t, 1);
          case "new-idea": return unitPart(k, t, parentLed ? (t === "B" ? 4 : 5) : 4, { methods: ["Method 1", "Method 2"] });
          case "spot-the-error": return unitPart(k, t, 1);
          case "practice": {
            if (shape.role === "practice-2") return unitPart(k, t, personal ? 10 : 12);
            const items = parentLed && shape.role === "slot" && shape.parts.length > 1 ? 3
              : parentLed && shape.parts.some((x) => x.kind === "picture-stories") ? 5 : 8;
            return unitPart(k, t, items, { faded: { watch: 1, finish: 2 } });
          }
          case "solve-it-two-ways": return unitPart(k, "A", 1, { methods: ["Method 1", "Method 2"] });
          case "word-problems": return unitPart(k, "A", 3);
          case "picture-stories":
            return track ? unitPart(k, "A", parentLed ? (shape.role === "practice" ? 4 : 6) : 3) : part(k, 3, { skills: [...new Set([...stepsBefore(day + 1), ...passedSkills, ...earlier])].slice(0, 3) });
          case "math-in-the-world": return unitPart(k, "A", 1);
          case "mixed-set": return part(k, sixPages ? 3 : 4, { skills: [...new Set([...stepsBefore(day + 1), ...passedSkills, ...earlier])] });
          case "friday-5": {
            const recent = [...new Set([...stepsBefore(day), ...input.reviews.filter((r) => r.interval <= 1 && eligible(r.skill)).map((r) => r.skill)])];
            const checks = day === 5 ? earlyBelow : [];
            return part(k, FRIDAY_5_ITEMS, { hints: false, skills: [...new Set([...checks.flatMap(c => c.skills), ...(recent.length > 0 ? recent : passedSkills.length > 0 ? passedSkills : earlier)])],
              ...(checks.length ? { weakChecks: checks.map(c => ({ ...c, items: 1 })) } : {}) });
          }
          case "challenge": return unitPart(k, t, personal ? 3 : parentLed || shape.parts.length > 1 ? 1 : 2,
            personal?.adjustments.hardChallenge ? { templateDifficulty: "hard" } : {});
          case "show-what-you-know": {
            const skills = sim.starts.length > 0 ? [...new Set(sim.starts.map((s) => s.skill))] : passedSkills.length > 0 ? passedSkills : teachSkills;
            const each = sim.starts.length > 0 ? sim.starts.length : skills.length;
            const items = each + Math.min(HARDEST_AGAIN, each);
            return part(k, parentLed ? clamp(items, PARENT_ITEMS) : items, { skills });
          }
          case "mini-test": return part(k, MINI_TEST_ITEMS, { hints: false, skills: supportSkills });
          case "unit-check": {
            const unit = checksOn(day)[idx - shape.parts.findIndex((x) => x.kind === "unit-check")];
            return part(k, UNIT_CHECK_ITEMS, { hints: false, skills: STANDARDS.get(unit)!.skills.map((x) => x.id), check: { unit } });
          }
          case "already-know-it": {
            const unit = knowItOn(day)!;
            const skills = level.units.find((u) => u.code === unit)!.skills.map((x) => x.id);
            const page = shape.role === "check-1" ? 1 : 2;
            const half = Math.ceil(skills.length / 2);
            const mine = page === 1 ? skills.slice(0, half) : skills.slice(half);
            return part(k, ALREADY_KNOW_IT_ITEMS, { hints: false, skills: mine.length > 0 ? mine : skills, check: { unit, page } });
          }
          case "level-test": {
            const mine = levelSkills.filter((_, s) => s % dayShapes.length === p);
            const skills = mine.length > 0 ? mine : [levelSkills[p % levelSkills.length]];
            return part(k, parentLed ? clamp(skills.length, PARENT_ITEMS) : skills.length, {
              hints: false,
              skills: skills.map((s) => s.id),
              test: { units: [...new Set(skills.map((s) => s.unit))], contextQuestions: p === 0 ? 1 : 0, sittings: parentLed ? 2 : 1 },
            });
          }
        }
      });
      const unit = out.find((x) => x.unit !== null)?.unit ?? null;
      return { number: p + 1, type: shape.type, unit, instructions, parts: out,
        ...(shape.role === "weak-practice" ? { weakPractice: weakPractice.get(day)!.unit } : {}) };
    });
    return { day, week: day <= DAYS_A_WEEK ? 1 : 2, kind, pages: pagesOut };
  });

  const REVIEWED = new Set<PartKind>(["remember-these", "mixed-set", "friday-5", "show-what-you-know", "picture-stories", "fix-it", "mini-test"]);
  if (steps || personal) {
    const sumsOf = (ref: StepRef | null) => !ref || levelSkills.find((s) => s.id === ref.skill)?.steps[ref.step - 1]?.sums !== false;
    for (const d of days) for (const page of d.pages) page.parts = page.parts.filter((p) => p.kind !== "solve-it-two-ways" || sumsOf(p.step));
    const skillOf = new Map(levelSkills.map((s) => [s.id, s]));
    const doneStep = (skill: string, day: number): number | null | undefined => {
      if (personal) return personalReviewStep(skill, day);
      const mine = sim.starts.filter((x) => x.skill === skill && x.day < day);
      if (mine.length) return Math.max(...mine.map((x) => x.step));
      const own = skillOf.get(skill);
      if (!own) {
        const at = level.skillLevels?.[skill];
        if (at !== undefined) return at < n ? null : undefined;
        return MAP_SKILLS.get(skill)!.standard.grade < levelGrade ? null : undefined;
      }
      if (own.delivery === "warm-up" || secureUnits.includes(own.unit)) return null;
      const passed = input.passed[skill] ?? 0;
      return passed > 0 ? Math.min(passed, stepCount(own)) : undefined;
    };
    for (const d of days) {
      const before = sim.starts.filter((x) => x.day < d.day).reverse();
      for (const page of d.pages) {
        page.parts = page.parts.map((p) => {
          if (p.step || p.items === 0) return p;
          const key = (x: { skill: string; step: number | null }) => `${x.skill}#${x.step}`;
          let list: { skill: string; step: number | null }[] = [];
          if (p.kind === "unit-check" || p.kind === "already-know-it") list = p.skills.map((skill) => ({ skill, step: 1 }));
          else if (p.kind === "level-test") list = p.skills.map((skill) => ({ skill, step: null }));
          else if (p.kind === "show-what-you-know") list = sim.starts.length ? sim.starts.filter((x) => x.day <= d.day).map((x) => ({ skill: x.skill, step: x.step })) : p.skills.flatMap((skill) => { const at = personal && secureUnits.includes(standardOf(skill).code) ? null : doneStep(skill, d.day); return at === undefined ? [] : [{ skill, step: at }]; });
          else if (REVIEWED.has(p.kind)) {
            const own = p.skills.flatMap((skill) => { const at = doneStep(skill, d.day); return at === undefined ? [] : [{ skill, step: at }]; });
            const spaced = (p.reviews ?? []).map((r) => ({ skill: r.skill, step: r.step }));
            const fix = p.kind === "fix-it" ? p.skills.map((skill) => ({ skill, step: doneStep(skill, d.day) ?? 1 })) : [];
            const checks = (p.weakChecks ?? []).flatMap(c => c.skills.map(skill => ({ skill, step: 1 })));
            list = [...checks, ...fix, ...spaced, ...(p.kind === "fix-it" || p.kind === "mini-test" ? [] : before.map((x) => ({ skill: x.skill, step: x.step }))), ...own];
          } else return p;
          const unique = list.filter((x, i) => list.findIndex((y) => key(y) === key(x)) === i)
            .filter(x => !personal || !REVIEWED.has(p.kind) || p.kind === "show-what-you-know"
              || personalReviewStep(x.skill, d.day) !== undefined && x.step !== null && x.step <= personalReviewStep(x.skill, d.day)!
                && (taughtStep(x.skill, d.day) > 0 || level.codeReviewSteps?.[x.skill]?.includes(x.step) || teachLess.has(standardOf(x.skill).code)));
          if (!unique.length && !personal) return p;
          return { ...p, skills: [...new Set(unique.map((x) => x.skill))], reviewSteps: unique };
        });
      }
    }
  }

  const timeShortfalls: RequiredTimeShortfall[] = [];
  const reviewFallbacks: ReviewFallback[] = [];
  if (personal) {
    for (const d of days) {
      const base = dayDifficulty(n, d.day);
      const shifted = dayDifficulty(n, Math.min(DAYS, d.day + personal.adjustments.stretchShift));
      d.difficulty = { ...shifted, helpLevel: d.day <= personal.adjustments.picturesThrough ? "pictures" : base.helpLevel,
        storyShare: personal.adjustments.storyShare ?? base.storyShare, maxMinutes: 35 };
      d.shortStories = personal.adjustments.shortStories;
      for (const page of d.pages) for (const p of page.parts) {
        if (p.kind === "remember-these") {
          p.skills = p.skills.filter(skill => rememberAllowed(skill, d.day));
          if (p.reviewSteps) p.reviewSteps = p.reviewSteps.filter(r => rememberAllowed(r.skill, d.day));
        }
        if (p.weakChecks) p.weakChecks = p.weakChecks.map(c => ({ ...c,
          skills: c.skills.filter(skill => personalReviewStep(skill, d.day) !== undefined),
        })).filter(c => c.skills.length > 0);
        if (p.fixIt) {
          p.fixIt = p.fixIt.filter(f => personalReviewStep(f.skill, d.day) !== undefined);
          p.items = p.fixIt.length;
        }
        if (p.kind === "word-problems" || p.kind === "picture-stories") {
          p.reviewSteps = [...(p.reviewSteps ?? []), ...storyPrerequisites]
            .filter((r, i, all) => all.findIndex(other => other.skill === r.skill && other.step === r.step) === i);
        }
        if (REVIEWED.has(p.kind) && p.items > 0 && p.skills.length === 0) {
          const today = sim.starts.filter(s => s.day === d.day).map(({ skill, step }) => ({ skill, step }));
          const below = Object.entries(level.codeReviewSteps ?? {}).flatMap(([skill, steps]) => {
            const step = steps.at(-1);
            return step !== undefined && (level.skillLevels?.[skill] ?? n) < n && eligible(skill)
              && (p.kind !== "remember-these" || rememberAllowed(skill, d.day)) ? [{ skill, step }] : [];
          });
          const refs = today.length ? today : below;
          p.skills = [...new Set(refs.map(s => s.skill))];
          p.reviewSteps = refs;
          if (!refs.length) p.items = 0;
          reviewFallbacks.push({ day: d.day, page: page.number, part: p.kind,
            source: today.length ? "today" : below.length ? "below-start" : "no-review", steps: refs, reason: "no eligible review steps" });
        }
        if (p.kind === "challenge") {
          const earlier = [...sim.starts.filter(s => s.day < d.day).map(s => ({ skill: s.skill, step: s.step })),
            ...d.pages.flatMap(pg => pg.parts.filter(part => part.kind === "remember-these").flatMap(part => part.reviewSteps ?? []))];
          p.reviewSteps = earlier.filter((r, i) => personal.secure.some(s => s.code === standardOf(r.skill).code)
            && earlier.findIndex(other => other.skill === r.skill && other.step === r.step) === i);
        }
        const allowed = [...new Set([...(p.step ? [p.step.skill] : []), ...(p.reviewSteps ?? []).map(r => r.skill)])];
        const secure = personal.secure.filter(s => allowed.some(id => standardOf(id).code === s.code));
        const preferences = secure.sort((a, b) => Number(b.certainty === "clear") - Number(a.certainty === "clear")).map(s => s.code);
        if (preferences.length && (p.kind === "challenge" || p.kind === "remember-these")) p.preferStandards = preferences;
      }
      const minutes = (p: PlannedPart) => p.kind === "new-idea" ? .5 + (n <= 9 ? 2 : n <= 18 ? 3 : 2) * .3
        : p.items * (p.kind === "warm-up" ? .08 : p.kind === "challenge" || p.kind === "word-problems" || p.kind === "picture-stories" ? .75
          : p.kind === "solve-it-two-ways" || p.kind === "spot-the-error" ? 1 : .3);
      const all = d.pages.flatMap(p => p.parts);
      const estimate = () => 2 + d.pages.length * .35 + all.filter(p => !p.extra).reduce((sum, p) => sum + minutes(p), 0);
      const estimated = estimate();
      if (estimated >= 35) return { ok: false, reason: `day ${d.day}: the planned estimate reaches 35 minutes` };
      const weekly = personal.parent.weeklyTime === "under_1h" ? 20 : personal.parent.weeklyTime === "1_to_2h" ? 25 : estimated;
      const target = Math.min(estimated, weekly) - (personal.behaviour?.lateDrop ? 5 : 0);
      const challenge = all.filter(p => p.kind === "challenge");
      const practice = [...d.pages].reverse().filter(page => page.parts.some(p => p.kind === "practice")).map(page => page.parts);
      if (personal.adjustments.extraChallenge) for (const p of challenge) p.extra = true;
      for (const block of [...challenge.map(p => [p]), ...practice]) {
        if (estimate() <= target) break;
        for (const p of block) p.extra = true;
      }
      const round = (v: number) => Math.round(v * 10) / 10;
      d.time = { estimated: round(estimated), required: round(estimate()), target: round(target) };
      const shortfall = round(d.time.required - d.time.target);
      if (shortfall > 0) timeShortfalls.push({ day: d.day, target: d.time.target, required: d.time.required, shortfall });
    }
  }

  if (ins) {
    const checked = new Set(days.flatMap(d => d.pages.flatMap(p => p.parts.flatMap(part => (part.weakChecks ?? []).filter(c => c.skills.length).map(c => c.unit)))));
    const decided = (section: InstructionOutcome["section"], code: string) => outcomes.some(o => o.section === section && o.value === code);
    const lost = [...teachLess].filter(code => !checked.has(code));
    if (lost.length) return planWith({ ...input, instructions: { ...ins, teachLess: ins.teachLess.filter(code => !lost.includes(code)) } }, [...carried,
      ...lost.map((code): InstructionOutcome => ({ section: "teach-less", value: code, applied: false, note: lessNoRoom.has(code)
        ? `${noRoom} It is taught as usual.` : "The book cannot print review questions for it yet. It is taught as usual." }))]);
    for (const code of teachLess) outcomes.push({ section: "teach-less", value: code, applied: true,
      note: "Not taught in this book. Review only: 2 Remember these questions on Days 2 to 4 and 1 Friday 5 question on Day 5." });
    for (const g of lowerGaps) outcomes.push(checked.has(g.unit)
      ? { section: "start-level", value: g.unit, applied: true, note: "A weak topic below the chosen start: checked on Days 2 to 4 and in the Friday 5." }
      : { section: "start-level", value: g.unit, applied: false, note: "A weak topic below the chosen start has no review questions code can print yet." });
    for (const code of new Set(ins.addReview)) if (!decided("add-review", code)) outcomes.push(checked.has(code)
      ? { section: "add-review", value: code, applied: true, note: "Remember these on Days 2 to 4 (2 questions a day) and 1 Friday 5 question on Day 5." }
      : { section: "add-review", value: code, applied: false, note: "It has no review questions code can print yet." });
    const extraDays = new Map([...weakPractice].map(([day, ref]) => [ref.unit, day]));
    for (const code of teachMore) {
      const first = sim.starts.find(st => st.unit === code);
      outcomes.push(first
        ? { section: "teach-more", value: code, applied: true, note: `Goes first: taught from Day ${first.day}${extraDays.has(code) ? ", with an extra practice page that day" : ""}.` }
        : { section: "teach-more", value: code, applied: false, note: remaining.has(code) ? "No room to start it in this book: the units it builds on come first." : "It has no steps left to teach." });
    }
  }

  const reviewedSkills = new Set(days.flatMap(d => d.pages.flatMap(page => page.parts.filter(part => part.items > 0)
    .flatMap(part => (part.reviewSteps ?? []).map(review => review.skill)))));
  const notReviewed = personal ? [...new Set([...input.profile.standards.map(s => s.code), ...level.units.map(u => u.code)])].flatMap(unit => {
    const skills = (STANDARDS.get(unit)?.skills ?? []).map(s => s.id).filter(skill => (level.skillLevels?.[skill] ?? 0) >= n
      && levelSkills.find(s => s.id === skill)?.delivery !== "warm-up" && taughtStep(skill, DAYS + 1) === 0 && !teachLess.has(unit) && !reviewedSkills.has(skill));
    const reason = secureUnits.includes(unit) && skills.some(skill => level.skillLevels?.[skill] === n)
      ? "not reviewed: secure on the assessment; no review scheduled in this book" as const
      : "not reviewed: taught in a later book" as const;
    return skills.length ? [{ unit, skills, reason }] : [];
  }) : [];

  for (const d of days) {
    for (const page of d.pages) {
      const empty = page.parts.find((x) => x.items > 0 && x.skills.length === 0);
      if (empty) return { ok: false, reason: `day ${d.day} page ${page.number}: ${empty.kind} has no skill to aim at` };
    }
  }

  const teachingDays = progress ? days.filter(d => d.pages.some(p => p.parts.some(p => p.step?.skill === progress.selection.skill))).map(d => d.day) : [];
  if (progress && progress.action !== "skill-complete" && (!teachingDays.length
    || !days.some(d => d.pages.some(p => p.parts.some(p => p.step?.skill === progress.target.skill && p.step.step === progress.target.step))))) {
    return { ok: false, reason: "unsupported progress target: no teaching room or unmet prerequisites" };
  }

  return {
    ok: true,
    plan: {
      ...(ins ? { instructions: { outcomes } } : {}),
      ...(input.progress ? { progress: { ...structuredClone(input.progress), checkWork: progress!.action === "repeat-check-work", teachingDays } } : {}),
      ...(input.previewDecisions ? { previewDecisions: input.previewDecisions.map(p => ({ ...structuredClone(p),
        teachingDays: days.filter(d => d.pages.some(page => page.parts.some(part => part.step?.skill === p.decision.selection.skill))).map(d => d.day) })) } : {}),
      ...(personal ? { personal: { ...personal, ...(timeShortfalls.length ? { timeShortfalls } : {}), ...(notReviewed.length ? { notReviewed } : {}), ...(reviewFallbacks.length ? { reviewFallbacks } : {}) } } : {}),
      level: n,
      lead: level.lead,
      pagesADay: { ...level.pagesPerDay },
      timeTarget: personal ? { min: Math.min(...days.map(d => d.time!.required)), max: Math.max(...days.map(d => d.time!.required)) }
        : { min: Math.min(level.dailyMinutes.min, 30), max: Math.min(level.dailyMinutes.max, 30) },
      testWorkbook,
      units: { A: unitsA.filter((code) => code === firstA || sim.starts.some((s) => s.unit === code)), B: unitB, support },
      newSteps: sim.starts,
      reviewShare: { target: level.reviewShare, planned: Math.round(shareOf(shapes) * 1000) / 1000 },
      fixItLater,
      reviewsAfter: reviewsAfter.sort(byDue),
      reviewsSkipped,
      checksSkipped,
      checks: [
        ...knowItUnits.flatMap((unit, i) => (teachDays[i] ? [{ unit, kind: "already-know-it" as const, day: teachDays[i] }] : [])),
        ...unitChecks.map((unit, i) => ({ unit, kind: "unit-check" as const, day: checkDays[i % checkDays.length] })),
      ],
      days,
    },
  };
}
