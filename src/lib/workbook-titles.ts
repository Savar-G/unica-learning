import type { Curriculum } from "@/lib/workbook-curriculum";
import type { PartKind, PlannedPage } from "@/lib/workbook-plan-data";
import { SKILL_TITLES } from "@/lib/workbook-skill-titles";
import { skillTitleProblems } from "@/lib/workbook-skill-title-check";
import { UNIT_TITLES } from "@/lib/workbook-unit-titles";
export { UNIT_TITLES };
export { TITLE_WORDS_MAX, titleWords, titleProblem } from "@/lib/workbook-title-rules";

const skillProblems = skillTitleProblems(SKILL_TITLES);
if (skillProblems.length) throw new Error(`Invalid workbook skill titles:\n${skillProblems.join("\n")}`);


const STRAND_TITLES: Readonly<Record<string, string>> = {
  N: "Numbers", O: "Operations", F: "Fractions and decimals", A: "Patterns and equations", MG: "Shapes and measuring", DP: "Data and chance",
};

const REVIEW_TITLES: Partial<Record<PartKind, string>> = {
  "warm-up": "Warm-up", "remember-these": "Review", "already-know-it": "Already know it?", "friday-5": "Friday 5",
  challenge: "Challenge", "show-what-you-know": "Show what you know", "math-in-the-world": "Math in the world",
  "unit-check": "Quick check", "mini-test": "Mini-test", "fix-it": "Fix it",
};
const BESIDE: ReadonlySet<PartKind> = new Set<PartKind>(["spot-the-error", "mixed-set", "solve-it-two-ways", "fix-it", "in-your-head", "warm-up"]);
const STORIES: ReadonlySet<PartKind> = new Set<PartKind>(["picture-stories", "word-problems"]);
const REVIEW: ReadonlySet<PartKind> = new Set<PartKind>(["remember-these", "friday-5", "challenge", "already-know-it", "unit-check", "mini-test"]);

export interface TitleSkills {
  unit(skill: string): string | null;
  strand(unit: string): string | null;
  max(skill: string): number | null;
}

function skillsTitle(skills: string[], s: TitleSkills): string {
  if (skills.length === 1) {
    const title = SKILL_TITLES[skills[0]];
    if (!title) throw new Error(`Missing workbook skill title: ${skills[0]}`);
    return title;
  }
  const mapped = skills.map((x) => s.unit(x));
  if (mapped.some((u) => u === null)) throw new Error("A workbook page has a skill with no unit");
  const units = [...new Set(mapped.filter((u): u is string => !!u))];
  if (units.length === 1 && UNIT_TITLES[units[0]]) return UNIT_TITLES[units[0]];
  const strands = [...new Set(units.map((u) => s.strand(u)))];
  if (units.length > 1 && strands.length === 1 && strands[0] && STRAND_TITLES[strands[0]]) return STRAND_TITLES[strands[0]];
  return "Mixed practice";
}

function storiesTitle(skills: string[], level: number, s: TitleSkills): string {
  const maxes = skills.map((x) => s.max(x));
  if (level > 12 || maxes.length === 0 || maxes.some((m) => m === null)) return "Word problems";
  return `Number stories to ${Math.max(...(maxes as number[]))}`;
}

export function pageTitle(page: Pick<PlannedPage, "type" | "parts">, level: number, s: TitleSkills): string {
  if (page.type === "level-test" || page.parts.some((p) => p.kind === "level-test")) return `Level U${level} test`;
  const parts = page.parts.filter((p) => p.items > 0 || p.kind === "new-idea");
  const kinds = [...new Set(parts.map((p) => p.kind))];
  const skills = (ps: typeof parts) => [...new Set(ps.flatMap((p) => p.skills))];
  const own = kinds.filter((k) => !BESIDE.has(k) || k === "warm-up");
  if (own.length === 1 && REVIEW_TITLES[own[0]]) return REVIEW_TITLES[own[0]]!;
  if (kinds.length === 1 && REVIEW_TITLES[kinds[0]]) return REVIEW_TITLES[kinds[0]]!;
  if (own.length === 2 && own.includes("remember-these") && own.includes("friday-5")) return "Review and Friday 5";
  if (own.length > 0 && own.every((k) => STORIES.has(k))) return storiesTitle(skills(parts), level, s);
  if (own.some((k) => REVIEW.has(k) || k === "show-what-you-know")) return own.length === 1 ? REVIEW_TITLES[own[0]] ?? "Mixed review" : "Mixed review";
  return skillsTitle(skills(parts), s);
}

export function curriculumTitleSkills(curriculum: Curriculum, max: (skill: string) => number | null): TitleSkills {
  return {
    unit: (skill) => curriculum.skill(skill)?.unit ?? null,
    strand: (unit) => curriculum.unit(unit)?.strand ?? null,
    max,
  };
}
