import { UP_ROUTE_TOP } from "./grades";
import type { Level, Strand } from "./types";
import type { BcSkill, BcStandard, SkillMap, SkillMapGrade } from "./skill-map/kit";
import { BC_SKILL_MAP } from "./bc-skill-map";
import { UPPER_STANDARDS } from "./bank/upper-grades";

export { BC_SKILL_MAP };
export type { BcSkill, BcStandard, SkillMap, SkillMapGrade };

export const ASSESSMENT_SKILL_MAP: SkillMap = {
  ...BC_SKILL_MAP,
  standards: [...BC_SKILL_MAP.standards, ...UPPER_STANDARDS],
};

export type LevelStandard = BcStandard & { grade: Level };

export const BC_LEVEL_STANDARDS: readonly LevelStandard[] = BC_SKILL_MAP.standards.filter((s): s is LevelStandard => s.grade <= UP_ROUTE_TOP);

export function skillMapProblems(map: SkillMap): string[] {
  const problems: string[] = [];
  const codes = new Set<string>();
  const ids = new Set<string>();
  for (const s of map.standards) {
    if (codes.has(s.code)) problems.push(`Standard ${s.code} is listed twice`);
    codes.add(s.code);
    if (s.skills.length === 0) problems.push(`Standard ${s.code} has no skills`);
    for (const k of s.skills) {
      if (ids.has(k.id)) problems.push(`Skill id ${k.id} is used twice`);
      ids.add(k.id);
      if (!k.id.startsWith(`${s.code}-`)) problems.push(`Skill ${k.id} is in standard ${s.code}, but its id does not start with "${s.code}-"`);
    }
  }
  const skills = new Map(map.standards.flatMap((s) => s.skills.map((k) => [k.id, k] as const)));
  const grade = new Map(map.standards.flatMap((s) => s.skills.map((k) => [k.id, s.grade] as const)));

  for (const [id, k] of skills) {
    for (const req of k.requires) {
      if (!skills.has(req)) problems.push(`${id} requires ${req}, which is not a skill in the map`);
      else if (grade.get(req)! > grade.get(id)!) problems.push(`${id} (grade ${grade.get(id)}) requires ${req}, taught later (grade ${grade.get(req)})`);
    }
  }

  const done = new Set<string>();
  const path: string[] = [];
  const visit = (id: string) => {
    if (done.has(id)) return;
    const at = path.indexOf(id);
    if (at >= 0) {
      problems.push(`Prerequisite cycle: ${[...path.slice(at), id].join(" requires ")}`);
      return;
    }
    path.push(id);
    for (const next of skills.get(id)?.requires ?? []) if (skills.has(next)) visit(next);
    path.pop();
    done.add(id);
  };
  for (const id of skills.keys()) visit(id);
  return problems;
}

export const STRAND_NAMES: Record<Strand, string> = {
  N: "Number sense and place value",
  O: "Operations",
  F: "Fractions, decimals, ratio and percent",
  A: "Patterns and algebra",
  MG: "Measurement and geometry",
  DP: "Data and probability",
};
