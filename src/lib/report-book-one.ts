import type { Grade, LearnerProfile, Level } from "@/lib/assessment";
import type { Curriculum } from "@/lib/workbook-curriculum";
import type { PartKind, WorkbookPlan } from "@/lib/workbook-plan-data";
import { SKILL_TITLES } from "@/lib/workbook-skill-titles";
import { UNIT_TITLES } from "@/lib/workbook-unit-titles";

export interface BookUnit {
  code: string;
  title: string;
  grade: Level;
  skills: string[];
}

export type BookCover = "main" | "review";

export interface BookOne {
  level: number;
  pagesADay: { min: number; max: number };
  days: number;
  minutes: number | null;
  main: BookUnit[];
  review: BookUnit[];
  warmUp: string[];
  challenge: { harder: boolean; twoWays: boolean; showWhatYouKnow: boolean };
  next: { grade: Level; titles: string[] };
  then: { grade: Level; titles: string[] } | null;
  covers: Record<string, BookCover>;
  later: string[];
  mix: BookMixPart[];
}

export interface BookMixPart {
  kind: "main" | "review" | "challenge" | "warm-up";
  code: string | null;
  items: number;
}

const MAIN_KINDS: ReadonlySet<PartKind> = new Set(["new-idea", "practice", "spot-the-error", "try-first", "word-problems", "picture-stories", "solve-it-two-ways", "challenge", "show-what-you-know", "math-in-the-world"]);
const REVIEW_KINDS: ReadonlySet<PartKind> = new Set(["remember-these", "friday-5", "fix-it", "mixed-set", "mini-test", "unit-check", "already-know-it"]);
const WARM_KINDS: ReadonlySet<PartKind> = new Set(["warm-up", "in-your-head"]);
const THEN_TITLES = 3;
const CHALLENGE_KINDS: ReadonlySet<PartKind> = new Set(["challenge", "solve-it-two-ways"]);
const MIX_REVIEW_KINDS: ReadonlySet<PartKind> = new Set([...REVIEW_KINDS, "show-what-you-know", "level-test"]);

export interface BookOneInput {
  profile: LearnerProfile;
  grade: Grade;
  assessmentId: string;
  completedAt: string;
  minutes: number;
  howWeHelp: "behind" | "on-grade" | "ahead";
}

export function bookOneFromPlan(plan: WorkbookPlan, c: Curriculum, profile: LearnerProfile): BookOne | null {
  const level = c.levels.find((l) => l.number === plan.level);
  if (!level) return null;
  const gradeOf = (code: string): Level => (c.level(c.unit(code)?.level ?? "")?.schoolGrade ?? level.schoolGrade) as Level;
  const unitOf = (skill: string) => c.skill(skill)?.unit ?? null;
  const teaching = [...plan.units.A, ...(plan.units.B ? [plan.units.B] : [])];
  const mainUnits = new Set(teaching);
  const mainSkills = new Map<string, Set<string>>();
  const reviewSkills = new Map<string, Set<string>>();
  const warm = new Set<string>();
  const kinds = new Set<PartKind>();
  for (const day of plan.days) for (const page of day.pages) for (const part of page.parts) {
    kinds.add(part.kind);
    const skills = "skills" in part && Array.isArray(part.skills) ? (part.skills as string[]) : [];
    for (const skill of skills) {
      const unit = unitOf(skill);
      if (!unit) continue;
      if (WARM_KINDS.has(part.kind)) warm.add(skill);
      else if (mainUnits.has(unit) && MAIN_KINDS.has(part.kind)) add(mainSkills, unit, skill);
      else if (!mainUnits.has(unit) && REVIEW_KINDS.has(part.kind)) add(reviewSkills, unit, skill);
    }
  }
  const mix = bookMix(plan, teaching, unitOf);
  const order = new Map((c.levelSkills(level.id) ?? []).map((s, i) => [s.id, i]));
  const unitList = (map: Map<string, Set<string>>): BookUnit[] =>
    [...map].map(([code, skills]) => ({
      code, title: UNIT_TITLES[code] ?? code, grade: gradeOf(code),
      skills: [...skills].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).map((s) => SKILL_TITLES[s] ?? s),
    }));
  const main = unitList(mainSkills).sort((a, b) => teaching.indexOf(a.code) - teaching.indexOf(b.code));
  if (!main.length) return null;
  const review = unitList(reviewSkills).sort((a, b) => a.grade - b.grade || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const clearSecure = new Set(profile.standards.filter((s) => s.status === "secure" && s.certainty === "clear").map((s) => s.code));
  const later = level.units.filter((u) => !mainUnits.has(u) && !clearSecure.has(u));
  const following = c.nextLevel(level.id);
  const covers: Record<string, BookCover> = {};
  for (const u of main) covers[u.code] = "main";
  for (const u of review) covers[u.code] ??= "review";
  return {
    level: plan.level,
    pagesADay: { ...plan.pagesADay },
    days: plan.days.length,
    minutes: plan.timeTarget ? Math.round(plan.timeTarget.max) : null,
    main,
    review,
    warmUp: [...warm].map((s) => SKILL_TITLES[s] ?? s),
    challenge: { harder: kinds.has("challenge"), twoWays: kinds.has("solve-it-two-ways"), showWhatYouKnow: kinds.has("show-what-you-know") },
    next: { grade: level.schoolGrade as Level, titles: later.map((u) => UNIT_TITLES[u] ?? u) },
    then: following ? { grade: following.schoolGrade as Level, titles: following.units.slice(0, THEN_TITLES).map((u) => UNIT_TITLES[u] ?? u) } : null,
    covers,
    later,
    mix,
  };
}

function bookMix(plan: WorkbookPlan, teaching: string[], unitOf: (skill: string) => string | null): BookMixPart[] {
  const main = new Map(teaching.map((u) => [u, 0]));
  let review = 0;
  let challenge = 0;
  let warm = 0;
  for (const day of plan.days) for (const page of day.pages) for (const part of page.parts) {
    const items = "items" in part && typeof part.items === "number" ? part.items : 0;
    if (WARM_KINDS.has(part.kind)) warm += items;
    else if (CHALLENGE_KINDS.has(part.kind)) challenge += items;
    else if (MIX_REVIEW_KINDS.has(part.kind)) review += items;
    else {
      const skills = "skills" in part && Array.isArray(part.skills) ? (part.skills as string[]) : [];
      const unit = skills.map(unitOf).find((u) => u !== null && main.has(u)) ?? teaching[0];
      main.set(unit, (main.get(unit) ?? 0) + items);
    }
  }
  const parts: BookMixPart[] = [
    ...[...main].map(([code, items]) => ({ kind: "main" as const, code, items })),
    { kind: "review", code: null, items: review },
    { kind: "challenge", code: null, items: challenge },
    { kind: "warm-up", code: null, items: warm },
  ];
  return parts.filter((p) => p.items > 0);
}

function add(map: Map<string, Set<string>>, unit: string, skill: string) {
  const set = map.get(unit) ?? new Set<string>();
  set.add(skill);
  map.set(unit, set);
}
